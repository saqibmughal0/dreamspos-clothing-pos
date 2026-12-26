import { describe, it, expect, vi, afterEach } from "vitest";
import { prisma } from "@dreamspos/database";
import { PosCheckoutSchema, UserRole } from "@dreamspos/shared";
import {
  assertLinesRespectPricingFloor,
  normalizePricingCategory,
  resolveProductPricingForCustomer,
  validateCustomerPricingActivationReadiness,
  validateProductPricingHierarchy,
} from "../src/utils/customerPricing";
import { settingsService } from "../src/modules/settings/settings.service";
import { customerController } from "../src/modules/customers/customer.controller";
import { productService } from "../src/modules/products/product.service";

const SAMPLE_PRODUCT = {
  name: "Embroidered Lawn Suit",
  costPrice: 4000,
  superWholesalePrice: 4200,
  wholesalePrice: 4500,
  sellingPrice: 7500,
};

describe("Customer-Based Pricing & Discount Control — End-to-End Business Rules", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1-6. Enforces exact tier defaults, floors, and boundary discounts for Super Wholesale, Wholesale, and Retail / Walk-in", () => {
    // Super Wholesale: Default 4,200 | Floor 4,000 | Max Disc 200
    const sw = resolveProductPricingForCustomer(SAMPLE_PRODUCT, "SUPER_WHOLESALE", true);
    expect(sw.defaultUnitPrice).toBe(4200);
    expect(sw.minPermittedUnitPrice).toBe(4000);
    expect(sw.maxDiscountPerPiece).toBe(200);

    // Discount Rs. 200 accepted at Rs. 4,000
    const swOk = assertLinesRespectPricingFloor(
      [{ productName: SAMPLE_PRODUCT.name, quantity: 1, unitPrice: 4200, minPermittedUnitPrice: 4000, lineDiscount: 200, appliedPricingCategory: "SUPER_WHOLESALE" }],
      0,
      true
    );
    expect(swOk[0].finalNetUnitPrice).toBe(4000);

    // Discount Rs. 201 rejected
    expect(() =>
      assertLinesRespectPricingFloor(
        [{ productName: SAMPLE_PRODUCT.name, quantity: 1, unitPrice: 4200, minPermittedUnitPrice: 4000, lineDiscount: 201, appliedPricingCategory: "SUPER_WHOLESALE" }],
        0,
        true
      )
    ).toThrow(/Max\. discount: Rs\. 200/);

    // Wholesale: Default 4,500 | Floor 4,200 | Max Disc 300
    const ws = resolveProductPricingForCustomer(SAMPLE_PRODUCT, "WHOLESALE", true);
    expect(ws.defaultUnitPrice).toBe(4500);
    expect(ws.minPermittedUnitPrice).toBe(4200);
    expect(ws.maxDiscountPerPiece).toBe(300);

    // Discount Rs. 300 accepted at Rs. 4,200
    const wsOk = assertLinesRespectPricingFloor(
      [{ productName: SAMPLE_PRODUCT.name, quantity: 1, unitPrice: 4500, minPermittedUnitPrice: 4200, lineDiscount: 300, appliedPricingCategory: "WHOLESALE" }],
      0,
      true
    );
    expect(wsOk[0].finalNetUnitPrice).toBe(4200);

    // Discount Rs. 301 rejected
    expect(() =>
      assertLinesRespectPricingFloor(
        [{ productName: SAMPLE_PRODUCT.name, quantity: 1, unitPrice: 4500, minPermittedUnitPrice: 4200, lineDiscount: 301, appliedPricingCategory: "WHOLESALE" }],
        0,
        true
      )
    ).toThrow(/Max\. discount: Rs\. 300/);

    // Retail / Walk-in (including anonymous null): Default 7,500 | Floor 4,500 | Max Disc 3,000
    const retail = resolveProductPricingForCustomer(SAMPLE_PRODUCT, null, true);
    expect(retail.appliedPricingCategory).toBe("WALK_IN");
    expect(retail.defaultUnitPrice).toBe(7500);
    expect(retail.minPermittedUnitPrice).toBe(4500);
    expect(retail.maxDiscountPerPiece).toBe(3000);

    // Discount Rs. 3,000 accepted at Rs. 4,500
    const retOk = assertLinesRespectPricingFloor(
      [{ productName: SAMPLE_PRODUCT.name, quantity: 1, unitPrice: 7500, minPermittedUnitPrice: 4500, lineDiscount: 3000, appliedPricingCategory: "WALK_IN" }],
      0,
      true
    );
    expect(retOk[0].finalNetUnitPrice).toBe(4500);

    // Discount Rs. 3,001 rejected
    expect(() =>
      assertLinesRespectPricingFloor(
        [{ productName: SAMPLE_PRODUCT.name, quantity: 1, unitPrice: 7500, minPermittedUnitPrice: 4500, lineDiscount: 3001, appliedPricingCategory: "WALK_IN" }],
        0,
        true
      )
    ).toThrow(/Max\. discount: Rs\. 3,000/);
  });

  it("7-10. Multi-quantity, multi-product independent tiers, and combined item + overall discount floor enforcement", () => {
    // Wholesale 3 Pcs × 4,500 = 13,500 | Max total discount = 900 | Min total = 12,600
    const multiQtyOk = assertLinesRespectPricingFloor(
      [{ productName: "Suit A", quantity: 3, unitPrice: 4500, minPermittedUnitPrice: 4200, lineDiscount: 900, appliedPricingCategory: "WHOLESALE" }],
      0,
      true
    );
    expect(multiQtyOk[0].finalNetUnitPrice).toBe(4200);

    // 3 Pcs with 600 item disc + 300 overall disc = 900 total (exact floor 4,200) -> accepted
    const combinedOk = assertLinesRespectPricingFloor(
      [{ productName: "Suit A", quantity: 3, unitPrice: 4500, minPermittedUnitPrice: 4200, lineDiscount: 600, appliedPricingCategory: "WHOLESALE" }],
      300,
      true
    );
    expect(combinedOk[0].allocatedOverallDiscount).toBe(300);
    expect(combinedOk[0].finalNetUnitPrice).toBe(4200);

    // 3 Pcs with 600 item disc + 301 overall disc -> rejected
    expect(() =>
      assertLinesRespectPricingFloor(
        [{ productName: "Suit A", quantity: 3, unitPrice: 4500, minPermittedUnitPrice: 4200, lineDiscount: 600, appliedPricingCategory: "WHOLESALE" }],
        301,
        true
      )
    ).toThrow(/permitted minimum price floor/);

    // Two products with different margins: overall discount cannot breach tighter product's floor
    expect(() =>
      assertLinesRespectPricingFloor(
        [
          { productName: "Tight Margin Item", quantity: 1, unitPrice: 4200, minPermittedUnitPrice: 4100, lineDiscount: 0, appliedPricingCategory: "SUPER_WHOLESALE" },
          { productName: "Wide Margin Item", quantity: 1, unitPrice: 4200, minPermittedUnitPrice: 3000, lineDiscount: 0, appliedPricingCategory: "SUPER_WHOLESALE" },
        ],
        300, // 150 allocated to each -> Tight Margin drops to 4,050 < 4,100 -> rejected
        true
      )
    ).toThrow(/Tight Margin Item/);
  });

  it("14-15 & 24. Validates pricing hierarchy, equal adjacent prices (0 discount), and feature OFF backward compatibility", () => {
    // Equal adjacent prices allowed -> zero discount allowance
    const equalProd = {
      name: "Fixed Price Scarf",
      costPrice: 1000,
      superWholesalePrice: 1000,
      wholesalePrice: 1000,
      sellingPrice: 1000,
    };
    expect(() => validateProductPricingHierarchy(equalProd, true)).not.toThrow();
    const resolvedEqual = resolveProductPricingForCustomer(equalProd, "WHOLESALE", true);
    expect(resolvedEqual.maxDiscountPerPiece).toBe(0);

    // Invalid hierarchies rejected
    expect(() =>
      validateProductPricingHierarchy(
        { name: "Bad 1", costPrice: 4500, superWholesalePrice: 4200, wholesalePrice: 4800, sellingPrice: 5000 },
        true
      )
    ).toThrow(/Super Wholesale price cannot be lower than Cost/);

    expect(() =>
      validateProductPricingHierarchy(
        { name: "Bad 2", costPrice: 4000, superWholesalePrice: 4600, wholesalePrice: 4500, sellingPrice: 5000 },
        true
      )
    ).toThrow(/Wholesale price cannot be lower than Super Wholesale/);

    expect(() =>
      validateProductPricingHierarchy(
        { name: "Bad 3", costPrice: 4000, superWholesalePrice: 4200, wholesalePrice: 5500, sellingPrice: 5000 },
        true
      )
    ).toThrow(/Retail \/ Walk-in price cannot be lower than Wholesale/);

    // Feature OFF preserves existing sellingPrice / costPrice behavior even when tiers are null
    const legacyProd = { name: "Legacy Kurta", costPrice: 1500, superWholesalePrice: null, wholesalePrice: null, sellingPrice: 3000 };
    const offResolved = resolveProductPricingForCustomer(legacyProd, "SUPER_WHOLESALE", false);
    expect(offResolved.appliedPricingCategory).toBeNull();
    expect(offResolved.defaultUnitPrice).toBe(3000);
    expect(offResolved.minPermittedUnitPrice).toBe(1500);
    expect(offResolved.maxDiscountPerPiece).toBe(1500);
  });

  it("22 & 25. Blocks feature activation when required tiers are missing, blocks non-Super-Admin toggles, and blocks Cashiers from assigning Wholesale/Super Wholesale", async () => {
    vi.spyOn(prisma.product, "findMany").mockResolvedValueOnce([
      {
        id: "p1",
        name: "Unconfigured Lawn",
        sku: "SKU-1",
        costPrice: 2000 as any,
        superWholesalePrice: null as any,
        wholesalePrice: null as any,
        sellingPrice: 4000 as any,
      },
    ] as any);
    vi.spyOn(prisma.customer, "findMany").mockResolvedValueOnce([
      { id: "c1", name: "VIP Buyer", customerType: "WHOLESALE", discountType: "PERCENTAGE", discountPercent: 15 as any },
    ] as any);

    const readiness = await validateCustomerPricingActivationReadiness("comp-1");
    expect(readiness.ready).toBe(false);
    expect(readiness.invalidProductCount).toBe(1);

    // Non-Super-Admin blocked from activating
    vi.spyOn(settingsService, "getSettings").mockResolvedValueOnce({
      customerPricing: { enabled: false },
    } as any);
    await expect(
      settingsService.updateSettings("comp-1", { customerPricing: { enabled: true } }, { id: "u2", role: UserRole.ADMIN })
    ).rejects.toThrow(/Only Super Admin/);

    // Cashier blocked from creating WHOLESALE customer
    let capturedStatus = 200;
    let capturedBody: any = null;
    const req: any = {
      user: { id: "cashier-1", companyId: "comp-1", role: UserRole.CASHIER },
      body: { name: "Ali Traders", customerType: "WHOLESALE", phone: "03001234567" },
    };
    const res: any = {
      status(code: number) {
        capturedStatus = code;
        return this;
      },
      json(payload: any) {
        capturedBody = payload;
        return this;
      },
    };
    await customerController.create(req, res, vi.fn());
    expect(capturedStatus).toBe(403);
    expect(capturedBody.message).toContain("not authorized");
    expect(normalizePricingCategory("Retail / Walk-in")).toBe("WALK_IN");
  });

  it("26. Validates anonymous generic pricingCategory in PosCheckoutSchema without fake customerId", () => {
    const validWholesaleAnon = PosCheckoutSchema.safeParse({
      storeId: "00000000-0000-0000-0000-000000000001",
      customerId: null,
      pricingCategory: "WHOLESALE",
      items: [{ productId: "11111111-1111-1111-1111-111111111111", quantity: 10, unitPrice: 4500, discountAmount: 3000 }],
      payments: [{ method: "CASH", amount: 42000 }],
    });
    expect(validWholesaleAnon.success).toBe(true);
    if (validWholesaleAnon.success) {
      expect(validWholesaleAnon.data.customerId).toBeNull();
      expect(validWholesaleAnon.data.pricingCategory).toBe("WHOLESALE");
    }

    const invalidCategory = PosCheckoutSchema.safeParse({
      storeId: "00000000-0000-0000-0000-000000000001",
      customerId: null,
      pricingCategory: "VIP_FAKE",
      items: [{ productId: "11111111-1111-1111-1111-111111111111", quantity: 1, unitPrice: 4500 }],
      payments: [{ method: "CASH", amount: 4500 }],
    });
    expect(invalidCategory.success).toBe(false);
  });

  it("27. productService.list resolves Cotton Kurta (4000/4200/4500/7500) to exact category prices when ON and preserves retail when OFF", async () => {
    const dbProduct = {
      id: "prod-kurta",
      name: "Cotton Kurta",
      sku: "KRT-02",
      articleCode: "ART-2026-2",
      season: "All-Season",
      fabric: "Cotton",
      gender: "Men",
      barcode: "8901234567890",
      categoryId: "cat-1",
      category: { name: "Kurtas" },
      brandId: null,
      brand: null,
      unit: { shortName: "Pcs" },
      costPrice: 4000,
      superWholesalePrice: 4200,
      wholesalePrice: 4500,
      sellingPrice: 7500,
      taxRate: 0,
      taxType: "EXCLUSIVE",
      alertQuantity: 5,
      stockBalances: [{ warehouseId: "wh-1", quantity: 100, reservedQuantity: 0 }],
      variants: [],
      image: null,
      images: null,
      isActive: true,
      createdAt: new Date("2026-12-25T00:00:00Z"),
    };

    const mockListQuery = () => {
      vi.spyOn(prisma.product, "findMany").mockResolvedValueOnce([dbProduct] as any);
      vi.spyOn(prisma.product, "count").mockResolvedValueOnce(1);
      vi.spyOn(prisma.auditLog, "findMany").mockResolvedValueOnce([] as any);
    };

    // Feature ON -> Super Wholesale = 4,200 (max disc 200)
    vi.spyOn(settingsService, "isCustomerPricingEnabled").mockResolvedValueOnce(true);
    mockListQuery();
    const swRes = await productService.list("comp-1", {
      viewerRole: UserRole.CASHIER,
      customerCategory: "SUPER_WHOLESALE",
    });
    expect(swRes.items[0].sellingPrice).toBe(4200);
    expect(swRes.items[0].effectiveSellingPrice).toBe(4200);
    expect(swRes.items[0].maxDiscountPerPiece).toBe(200);
    expect((swRes.items[0] as any).costPrice).toBeUndefined(); // Cashier confidentiality

    // Feature ON -> Wholesale = 4,500 (max disc 300)
    vi.spyOn(settingsService, "isCustomerPricingEnabled").mockResolvedValueOnce(true);
    mockListQuery();
    const wsRes = await productService.list("comp-1", {
      viewerRole: UserRole.SUPER_ADMIN,
      customerCategory: "WHOLESALE",
    });
    expect(wsRes.items[0].effectiveSellingPrice).toBe(4500);
    expect(wsRes.items[0].maxDiscountPerPiece).toBe(300);

    // Feature ON -> Retail / Walk-in = 7,500 (max disc 3,000)
    vi.spyOn(settingsService, "isCustomerPricingEnabled").mockResolvedValueOnce(true);
    mockListQuery();
    const retRes = await productService.list("comp-1", {
      viewerRole: UserRole.CASHIER,
      customerCategory: "WALK_IN",
    });
    expect(retRes.items[0].sellingPrice).toBe(7500);
    expect(retRes.items[0].effectiveSellingPrice).toBe(7500);
    expect(retRes.items[0].maxDiscountPerPiece).toBe(3000);

    // Feature OFF -> Super Wholesale still preserves standard sellingPrice (7,500)
    vi.spyOn(settingsService, "isCustomerPricingEnabled").mockResolvedValueOnce(false);
    mockListQuery();
    const offRes = await productService.list("comp-1", {
      viewerRole: UserRole.CASHIER,
      customerCategory: "SUPER_WHOLESALE",
    });
    expect(offRes.items[0].sellingPrice).toBe(7500);
    expect(offRes.items[0].customerPricingEnabled).toBe(false);
  });
});
