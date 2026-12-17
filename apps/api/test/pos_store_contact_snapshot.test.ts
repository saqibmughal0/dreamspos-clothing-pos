import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@dreamspos/database";
import { PaymentMethod, SalesChannel, UserRole } from "@dreamspos/shared";
import { PosService } from "../src/modules/pos/pos.service";

describe("POS Invoice — Dynamic Store-Wise Address, Contact & Historical Snapshot", () => {
  const posService = new PosService();
  const companyId = "comp-store-contact";
  const productId = "prod-kurta-1";

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  function mockCheckoutForStore(
    store: { id: string; name: string; address: string | null; phone: string | null; whatsapp: string | null },
    cashierId: string
  ) {
    const saleCreateSpy = vi.fn().mockImplementation(async ({ data }: any) => ({
      id: `sale-${store.id}-${cashierId}`,
      ...data,
      createdAt: new Date("2026-12-17T06:00:00Z"),
      customer: null,
      cashier: { id: cashierId, name: `Cashier ${cashierId}`, email: `${cashierId}@test.local` },
      items: data.items.create.map((it: any) => ({
        ...it,
        product: { name: "Silk Kurta", articleCode: "ART-01", sku: "SKU-01" },
      })),
      payments: data.payments.create,
    }));

    const tx: any = {
      cashRegisterSession: {
        findFirst: vi.fn().mockResolvedValue({
          id: `sess-${store.id}`,
          registerId: `reg-${store.id}`,
          register: {
            id: `reg-${store.id}`,
            name: `${store.name} REG`,
            terminalId: "REG-01",
            storeId: store.id,
            store: { ...store, isActive: true },
          },
        }),
      },
      customer: { findFirst: vi.fn().mockResolvedValue(null) },
      warehouse: { findFirst: vi.fn().mockResolvedValue({ id: `wh-${store.id}` }) },
      product: {
        findFirst: vi.fn().mockResolvedValue({
          id: productId,
          name: "Silk Kurta",
          sellingPrice: 4500,
          costPrice: 3500,
        }),
      },
      stockBalance: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      stockMovement: { create: vi.fn().mockResolvedValue({ id: "mv-1" }) },
      setting: { findMany: vi.fn().mockResolvedValue([]) },
      sale: { count: vi.fn().mockResolvedValue(0), create: saleCreateSpy },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));
    return { saleCreateSpy };
  }

  it("1. Saves store-specific address, phone & WhatsApp snapshots for Canal Point, Azam Market, and multiple cashiers at the same store", async () => {
    const canalStore = {
      id: "store-canal",
      name: "Canal Point",
      address: "First Floor Canal Point Near EURO Store Lahore.",
      phone: "042-35711111",
      whatsapp: "03214040470",
    };
    const azamStore = {
      id: "store-azam",
      name: "Azam Market",
      address: "Shop 14, Azam Cloth Market, Lahore.",
      phone: "042-37654321",
      whatsapp: null,
    };

    const { saleCreateSpy: canalSpy1 } = mockCheckoutForStore(canalStore, "cashier-c1");
    const canalRes1 = await posService.checkout(
      companyId,
      "cashier-c1",
      {
        storeId: canalStore.id,
        customerId: null,
        channel: SalesChannel.POS,
        items: [{ productId, quantity: 1, unitPrice: 4500, discountAmount: 0, taxAmount: 0 }],
        orderDiscount: 0,
        shippingFee: 0,
        payments: [{ method: PaymentMethod.CASH, amount: 4500 }],
      },
      UserRole.CASHIER
    );
    expect(canalRes1.storeAddress).toBe(canalStore.address);
    expect(canalRes1.storeWhatsapp).toBe(canalStore.whatsapp);
    expect(canalRes1.storePhone).toBe(canalStore.phone);
    expect(canalSpy1.mock.calls[0][0].data.storeAddressSnapshot).toBe(canalStore.address);
    expect(canalSpy1.mock.calls[0][0].data.storeWhatsappSnapshot).toBe(canalStore.whatsapp);

    // Second cashier at Canal Point gets identical store contact snapshot
    mockCheckoutForStore(canalStore, "cashier-c2");
    const canalRes2 = await posService.checkout(
      companyId,
      "cashier-c2",
      {
        storeId: canalStore.id,
        customerId: null,
        channel: SalesChannel.POS,
        items: [{ productId, quantity: 1, unitPrice: 4500, discountAmount: 0, taxAmount: 0 }],
        orderDiscount: 0,
        shippingFee: 0,
        payments: [{ method: PaymentMethod.CASH, amount: 4500 }],
      },
      UserRole.CASHIER
    );
    expect(canalRes2.storeAddress).toBe(canalStore.address);
    expect(canalRes2.storeWhatsapp).toBe(canalStore.whatsapp);

    // Azam Market cashier gets Azam Market address & phone (no WhatsApp, never Canal Point)
    const { saleCreateSpy: azamSpy } = mockCheckoutForStore(azamStore, "cashier-a1");
    const azamRes = await posService.checkout(
      companyId,
      "cashier-a1",
      {
        storeId: azamStore.id,
        customerId: null,
        channel: SalesChannel.POS,
        items: [{ productId, quantity: 1, unitPrice: 4500, discountAmount: 0, taxAmount: 0 }],
        orderDiscount: 0,
        shippingFee: 0,
        payments: [{ method: PaymentMethod.CASH, amount: 4500 }],
      },
      UserRole.CASHIER
    );
    expect(azamRes.storeAddress).toBe(azamStore.address);
    expect(azamRes.storePhone).toBe(azamStore.phone);
    expect(azamRes.storeWhatsapp).toBe("");
    expect(azamSpy.mock.calls[0][0].data.storeAddressSnapshot).toBe(azamStore.address);
    expect(azamSpy.mock.calls[0][0].data.storeWhatsappSnapshot).toBeNull();
  });

  it("2. Historical receipt reprint preserves original saved snapshot even after store address/phone/WhatsApp changes", async () => {
    vi.spyOn(prisma.sale, "findFirst").mockResolvedValueOnce({
      id: "sale-hist-1",
      companyId,
      storeId: "store-azam",
      invoiceNumber: "INV-20261217-0001",
      createdAt: new Date("2026-12-17T06:00:00Z"),
      storeAddressSnapshot: "Old Shop 14, Azam Market",
      storePhoneSnapshot: "042-1111111",
      storeWhatsappSnapshot: null,
      subtotal: 4500,
      discountAmount: 0,
      taxAmount: 0,
      shippingFee: 0,
      totalAmount: 4500,
      paidAmount: 4500,
      dueAmount: 0,
      paymentStatus: "PAID",
      notes: "",
      company: { name: "M. Bilal Collection" },
      store: {
        id: "store-azam",
        name: "Azam Market",
        address: "NEW Updated Azam Market Plaza",
        phone: "042-9999999",
        whatsapp: "0300-9999999",
      },
      registerSession: null,
      cashier: { name: "Azam Cashier" },
      customer: null,
      items: [],
      payments: [],
    } as any);

    const receipt = await posService.getReceiptData("sale-hist-1", companyId, {
      role: UserRole.SUPER_ADMIN,
    });
    expect(receipt?.storeAddress).toBe("Old Shop 14, Azam Market");
    expect(receipt?.storePhone).toBe("042-1111111");
    expect(receipt?.storeWhatsapp).toBe("");
  });

  it("3. Legacy historical invoice without snapshot falls back to original sale's associated store record", async () => {
    vi.spyOn(prisma.sale, "findFirst").mockResolvedValueOnce({
      id: "sale-legacy-1",
      companyId,
      storeId: "store-new-branch",
      invoiceNumber: "INV-20261101-0005",
      createdAt: new Date("2026-11-01T06:00:00Z"),
      storeAddressSnapshot: null,
      storePhoneSnapshot: null,
      storeWhatsappSnapshot: null,
      subtotal: 2000,
      discountAmount: 0,
      taxAmount: 0,
      shippingFee: 0,
      totalAmount: 2000,
      paidAmount: 2000,
      dueAmount: 0,
      paymentStatus: "PAID",
      notes: "",
      company: { name: "M. Bilal Collection" },
      store: {
        id: "store-new-branch",
        name: "Liberty Branch",
        address: "Main Blvd Liberty Market, Lahore",
        phone: "042-5556677",
        whatsapp: "0322-5556677",
      },
      registerSession: null,
      cashier: { name: "Liberty Cashier" },
      customer: null,
      items: [],
      payments: [],
    } as any);

    const receipt = await posService.getReceiptData("sale-legacy-1", companyId, {
      role: UserRole.ADMIN,
    });
    expect(receipt?.storeAddress).toBe("Main Blvd Liberty Market, Lahore");
    expect(receipt?.storePhone).toBe("042-5556677");
    expect(receipt?.storeWhatsapp).toBe("0322-5556677");
  });
});
