import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@dreamspos/database";
import { UserRole, hasPermission } from "@dreamspos/shared";
import { StoreInvoiceSettingsService } from "../src/modules/settings/storeInvoiceSettings.service";
import { settingsService } from "../src/modules/settings/settings.service";
import { settingsRouter } from "../src/modules/settings/settings.routes";

describe("Store-Wise Invoice Settings Module — RBAC, Branch Isolation & Audit", () => {
  const service = new StoreInvoiceSettingsService();
  const companyId = "comp-bilal";
  const canalStoreId = "store-canal";
  const azamStoreId = "store-azam";

  const canalStore = {
    id: canalStoreId,
    companyId,
    name: "Canal Point",
    code: "CP-01",
    address: "First Floor Canal Point Near EURO Store Lahore.",
    phone: "042-35711111",
    whatsapp: "03214040470",
    isActive: true,
    invoiceSetting: null,
  };

  const azamStore = {
    id: azamStoreId,
    companyId,
    name: "Azam Market",
    code: "AM-02",
    address: "Shop 14, Azam Cloth Market, Lahore.",
    phone: "042-37654321",
    whatsapp: null,
    isActive: true,
    invoiceSetting: null,
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(settingsService, "getSettings").mockResolvedValue({
      email: "info@bilalofficial.com",
      website: "www.bilalofficial.com",
      logo: "/assets/img/logo.png",
      receipt: {
        headerMessage: "",
        footerMessage: "Thank you for your purchase!",
        showBarcode: true,
        showCashier: true,
        showCustomer: true,
      },
      policies: {
        returnWindowDays: 14,
        exchangeWindowDays: 30,
        terms: "Original receipt required.",
      },
    } as any);
  });

  it("1. SUPER_ADMIN can list and configure all active stores independently without cross-store bleed", async () => {
    vi.spyOn(prisma.store, "findMany").mockResolvedValue([canalStore, azamStore] as any);

    const listRes = await service.listAuthorizedStores(companyId, {
      userId: "super-1",
      role: UserRole.SUPER_ADMIN,
      userStoreId: null,
    });
    expect(listRes.canSelectStore).toBe(true);
    expect(listRes.stores).toHaveLength(2);
    expect(listRes.stores[0].storeName).toBe("Canal Point");
    expect(listRes.stores[1].storeName).toBe("Azam Market");
    expect(listRes.stores[1].storeAddress).toBe("Shop 14, Azam Cloth Market, Lahore.");
    expect(listRes.stores[1].whatsapp).toBe("");
  });

  it("2. Canal Point CASHIER can access/save ONLY Canal Point and is blocked (403) from Azam Market", async () => {
    vi.spyOn(prisma.store, "findMany").mockResolvedValue([canalStore] as any);
    const listRes = await service.listAuthorizedStores(companyId, {
      userId: "cashier-canal",
      role: UserRole.CASHIER,
      userStoreId: canalStoreId,
    });
    expect(listRes.canSelectStore).toBe(false);
    expect(listRes.stores).toHaveLength(1);
    expect(listRes.stores[0].storeId).toBe(canalStoreId);

    // Cross-store GET blocked with 403
    await expect(
      service.getForStore(companyId, azamStoreId, {
        userId: "cashier-canal",
        role: UserRole.CASHIER,
        userStoreId: canalStoreId,
      })
    ).rejects.toThrow(/not authorized to access or modify another store/i);

    // Cross-store PUT blocked with 403
    await expect(
      service.upsertForStore(
        companyId,
        azamStoreId,
        { storeAddress: "Hacked Address" },
        {
          userId: "cashier-canal",
          role: UserRole.CASHIER,
          userStoreId: canalStoreId,
        }
      )
    ).rejects.toThrow(/not authorized to access or modify another store/i);
  });

  it("3. CASHIER without store assignment and unauthorized roles (ACCOUNTANT, INVENTORY, SUPERVISOR) are rejected with 403", async () => {
    await expect(
      service.listAuthorizedStores(companyId, {
        userId: "cashier-unassigned",
        role: UserRole.CASHIER,
        userStoreId: null,
      })
    ).rejects.toThrow(/not assigned to an authorized store/i);

    for (const role of [UserRole.ACCOUNTANT, UserRole.INVENTORY, UserRole.SUPERVISOR]) {
      await expect(
        service.listAuthorizedStores(companyId, {
          userId: `user-${role}`,
          role,
          userStoreId: canalStoreId,
        })
      ).rejects.toThrow(/do not have permission/i);
    }
  });

  it("4. Saving store invoice settings persists independently, syncs Store contact info, and records AuditLog", async () => {
    vi.spyOn(prisma.store, "findFirst").mockResolvedValue(azamStore as any);
    const upsertSpy = vi.fn().mockImplementation(async ({ create }: any) => ({
      id: "sis-azam-1",
      ...create,
      updatedAt: new Date("2026-12-17T06:20:00Z"),
      updatedBy: { id: "cashier-azam", name: "Azam Cashier", email: "azam@mrbilal.local" },
    }));
    const storeUpdateSpy = vi.fn().mockResolvedValue({});
    const auditCreateSpy = vi.fn().mockResolvedValue({});

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        storeInvoiceSetting: { upsert: upsertSpy },
        store: { update: storeUpdateSpy },
        auditLog: { create: auditCreateSpy },
      })
    );

    const saved = await service.upsertForStore(
      companyId,
      azamStoreId,
      {
        storeAddress: "Shop 22, New Azam Cloth Plaza, Lahore",
        phone: "042-37650000",
        whatsapp: "0300-7778899",
        email: "azam@bilalofficial.com",
        website: "www.bilalofficial.com",
        receiptHeaderMessage: "Wholesale & Retail Outlet",
        receiptFooterMessage: "Thank you for visiting Azam Market!",
        showInvoiceBarcode: true,
        showCashierName: true,
        showCustomerName: true,
        policyTerms: "Exchange within 7 days with original bill.",
      },
      {
        userId: "cashier-azam",
        role: UserRole.CASHIER,
        userStoreId: azamStoreId,
      }
    );

    expect(saved.storeId).toBe(azamStoreId);
    expect(saved.storeAddress).toBe("Shop 22, New Azam Cloth Plaza, Lahore");
    expect(saved.whatsapp).toBe("0300-7778899");
    expect(saved.receiptHeaderMessage).toBe("Wholesale & Retail Outlet");
    expect(saved.policyTerms).toBe("Exchange within 7 days with original bill.");
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    expect(storeUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: azamStoreId },
        data: {
          address: "Shop 22, New Azam Cloth Plaza, Lahore",
          phone: "042-37650000",
          whatsapp: "0300-7778899",
        },
      })
    );
    expect(auditCreateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: "cashier-azam",
          action: "STORE_INVOICE_SETTINGS_UPDATED",
          entityType: "STORE_INVOICE_SETTING",
          entityId: azamStoreId,
        }),
      })
    );
  });

  it("5. CASHIER role automatically has view/update permissions (never delete), and DELETE /api/settings/invoice-stores/:storeId returns 403", () => {
    expect(hasPermission(UserRole.CASHIER, "settings.invoice.view")).toBe(true);
    expect(hasPermission(UserRole.CASHIER, "settings.invoice.update")).toBe(true);
    expect(hasPermission(UserRole.CASHIER, "settings.invoice.delete")).toBe(false);

    const deleteLayer = (settingsRouter as any).stack.find(
      (layer: any) => layer.route?.path === "/invoice-stores/:storeId" && layer.route?.methods?.delete
    );
    expect(deleteLayer).toBeTruthy();

    const deleteHandler = deleteLayer.route.stack[0].handle;
    const jsonSpy = vi.fn();
    const statusSpy = vi.fn().mockReturnValue({ json: jsonSpy });
    deleteHandler({ params: { storeId: canalStoreId } }, { status: statusSpy });

    expect(statusSpy).toHaveBeenCalledWith(403);
    expect(jsonSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        message: expect.stringMatching(/deleting store invoice settings is not permitted/i),
      })
    );
  });
});
