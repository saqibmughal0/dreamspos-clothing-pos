import { prisma } from "@dreamspos/database";
import { UserRole, hasPermission } from "@dreamspos/shared";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../utils/errors";
import { isMultiBranchRole } from "../../utils/branchScope";
import { settingsService } from "./settings.service";

export interface StoreInvoiceSettingsActor {
  userId: string;
  role: UserRole;
  userStoreId?: string | null;
}

export interface StoreInvoiceSettingsPayload {
  storeAddress?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  website?: string | null;
  logo?: string | null;
  receiptHeaderMessage?: string | null;
  receiptFooterMessage?: string | null;
  showInvoiceBarcode?: boolean;
  showCashierName?: boolean;
  showCustomerName?: boolean;
  policyTerms?: string | null;
}

export interface StoreInvoiceSettingsResponse {
  storeId: string;
  storeName: string;
  storeCode: string;
  storeAddress: string;
  phone: string;
  whatsapp: string;
  email: string;
  website: string;
  logo: string;
  companyDefaultLogo: string;
  receiptHeaderMessage: string;
  receiptFooterMessage: string;
  showInvoiceBarcode: boolean;
  showCashierName: boolean;
  showCustomerName: boolean;
  policyTerms: string;
  hasCustomSettings: boolean;
  updatedAt: string | null;
  updatedBy: { id: string; name: string; email: string } | null;
}

function cleanOptionalText(val: unknown, maxLen = 1000): string | null {
  if (val === undefined || val === null) return null;
  const trimmed = String(val).trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLen) {
    throw new BadRequestError(`Field value exceeds maximum length of ${maxLen} characters.`);
  }
  return trimmed;
}

function assertCanAccessInvoiceSettings(actor: StoreInvoiceSettingsActor, requireWrite = false): void {
  const perm = requireWrite ? "settings.invoice.update" : "settings.invoice.view";
  if (!hasPermission(actor.role, perm)) {
    throw new ForbiddenError("Forbidden: You do not have permission to access Store Invoice Settings.");
  }
}

function assertStoreAccess(storeId: string, actor: StoreInvoiceSettingsActor): void {
  if (isMultiBranchRole(actor.role)) return;
  if (!actor.userStoreId || !String(actor.userStoreId).trim()) {
    throw new ForbiddenError(
      "Forbidden: Your account is not assigned to an authorized store. Please contact an administrator."
    );
  }
  if (actor.userStoreId !== storeId) {
    throw new ForbiddenError(
      "Forbidden: You are not authorized to access or modify another store's invoice settings."
    );
  }
}

function buildEffectiveStoreInvoiceSettings(
  store: any,
  setting: any | null,
  companySettings: any | null
): StoreInvoiceSettingsResponse {
  const companyEmail = typeof companySettings?.email === "string" ? companySettings.email.trim() : "";
  const companyWebsite = typeof companySettings?.website === "string" ? companySettings.website.trim() : "";
  const companyLogo = typeof companySettings?.logo === "string" ? companySettings.logo.trim() : "";
  const companyReceiptFooter =
    typeof companySettings?.receipt?.footerMessage === "string" && companySettings.receipt.footerMessage.trim()
      ? companySettings.receipt.footerMessage.trim()
      : "Thank you for your purchase!";
  const companyPolicyTerms =
    typeof companySettings?.policies?.terms === "string" ? companySettings.policies.terms.trim() : "";

  const hasCustom = Boolean(setting);

  return {
    storeId: store.id,
    storeName: store.name || "",
    storeCode: store.code || "",
    // Strictly store-specific address/phone/whatsapp — NEVER fall back to another store or hardcoded address
    storeAddress: hasCustom
      ? (setting.storeAddress ?? "").trim()
      : (store.address ?? "").trim(),
    phone: hasCustom
      ? (setting.phone ?? "").trim()
      : (store.phone ?? "").trim(),
    whatsapp: hasCustom
      ? (setting.whatsapp ?? "").trim()
      : (store.whatsapp ?? "").trim(),
    email: hasCustom
      ? (setting.email ?? "").trim()
      : companyEmail,
    website: hasCustom
      ? (setting.website ?? "").trim()
      : companyWebsite,
    logo: hasCustom
      ? (setting.logo ?? "").trim()
      : companyLogo,
    companyDefaultLogo: companyLogo,
    receiptHeaderMessage: hasCustom
      ? (setting.receiptHeaderMessage ?? "").trim()
      : "",
    receiptFooterMessage: hasCustom
      ? (setting.receiptFooterMessage ?? "").trim()
      : companyReceiptFooter,
    showInvoiceBarcode: hasCustom
      ? Boolean(setting.showInvoiceBarcode)
      : Boolean(companySettings?.receipt?.showBarcode ?? true),
    showCashierName: hasCustom
      ? Boolean(setting.showCashierName)
      : Boolean(companySettings?.receipt?.showCashier ?? true),
    showCustomerName: hasCustom
      ? Boolean(setting.showCustomerName)
      : Boolean(companySettings?.receipt?.showCustomer ?? true),
    policyTerms: hasCustom
      ? (setting.policyTerms ?? "").trim()
      : companyPolicyTerms,
    hasCustomSettings: hasCustom,
    updatedAt: setting?.updatedAt ? new Date(setting.updatedAt).toISOString() : null,
    updatedBy: setting?.updatedBy
      ? {
          id: setting.updatedBy.id,
          name: setting.updatedBy.name,
          email: setting.updatedBy.email,
        }
      : null,
  };
}

export class StoreInvoiceSettingsService {
  async listAuthorizedStores(companyId: string, actor: StoreInvoiceSettingsActor) {
    assertCanAccessInvoiceSettings(actor, false);

    const multiBranch = isMultiBranchRole(actor.role);
    if (!multiBranch && (!actor.userStoreId || !String(actor.userStoreId).trim())) {
      throw new ForbiddenError(
        "Forbidden: Your account is not assigned to an authorized store. Please contact an administrator."
      );
    }

    const where: any = { companyId, isActive: true };
    if (!multiBranch) {
      where.id = actor.userStoreId;
    }

    const stores = await prisma.store.findMany({
      where,
      orderBy: { name: "asc" },
      include: {
        invoiceSetting: {
          include: {
            updatedBy: { select: { id: true, name: true, email: true } },
          },
        },
      },
    });

    const companySettings = await settingsService.getSettings(companyId);

    return {
      canSelectStore: multiBranch || stores.length > 1,
      stores: stores.map((store) =>
        buildEffectiveStoreInvoiceSettings(store, (store as any).invoiceSetting || null, companySettings)
      ),
    };
  }

  async getForStore(companyId: string, storeId: string, actor: StoreInvoiceSettingsActor) {
    assertCanAccessInvoiceSettings(actor, false);
    if (!storeId || !String(storeId).trim()) {
      throw new BadRequestError("Store ID is required.");
    }
    assertStoreAccess(storeId, actor);

    const store = await prisma.store.findFirst({
      where: { id: storeId, companyId },
      include: {
        invoiceSetting: {
          include: {
            updatedBy: { select: { id: true, name: true, email: true } },
          },
        },
      },
    });

    if (!store) {
      throw new NotFoundError("Store not found for your company.");
    }

    const companySettings = await settingsService.getSettings(companyId);
    return buildEffectiveStoreInvoiceSettings(store, (store as any).invoiceSetting || null, companySettings);
  }

  async upsertForStore(
    companyId: string,
    storeId: string,
    input: StoreInvoiceSettingsPayload,
    actor: StoreInvoiceSettingsActor
  ) {
    assertCanAccessInvoiceSettings(actor, true);
    if (!storeId || !String(storeId).trim()) {
      throw new BadRequestError("Store ID is required.");
    }
    assertStoreAccess(storeId, actor);

    const store = await prisma.store.findFirst({
      where: { id: storeId, companyId },
      include: { invoiceSetting: true },
    });

    if (!store) {
      throw new NotFoundError("Store not found for your company.");
    }

    const emailVal = cleanOptionalText(input.email, 191);
    if (emailVal && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal)) {
      throw new BadRequestError("Please enter a valid email address.");
    }

    const sanitized = {
      storeAddress: cleanOptionalText(input.storeAddress, 500),
      phone: cleanOptionalText(input.phone, 50),
      whatsapp: cleanOptionalText(input.whatsapp, 50),
      email: emailVal,
      website: cleanOptionalText(input.website, 191),
      logo: cleanOptionalText(input.logo, 1000),
      receiptHeaderMessage: cleanOptionalText(input.receiptHeaderMessage, 500),
      receiptFooterMessage: cleanOptionalText(input.receiptFooterMessage, 500),
      showInvoiceBarcode:
        input.showInvoiceBarcode !== undefined ? Boolean(input.showInvoiceBarcode) : true,
      showCashierName:
        input.showCashierName !== undefined ? Boolean(input.showCashierName) : true,
      showCustomerName:
        input.showCustomerName !== undefined ? Boolean(input.showCustomerName) : true,
      policyTerms: cleanOptionalText(input.policyTerms, 1500),
    };

    const previousSetting = (store as any).invoiceSetting || null;

    const updated = await prisma.$transaction(async (tx) => {
      const savedSetting = await tx.storeInvoiceSetting.upsert({
        where: { storeId: store.id },
        create: {
          companyId,
          storeId: store.id,
          ...sanitized,
          updatedById: actor.userId,
        },
        update: {
          ...sanitized,
          updatedById: actor.userId,
        },
        include: {
          updatedBy: { select: { id: true, name: true, email: true } },
        },
      });

      // Keep Store contact fields synchronized so Store Management & Invoice Settings never conflict
      await tx.store.update({
        where: { id: store.id },
        data: {
          address: sanitized.storeAddress,
          phone: sanitized.phone,
          whatsapp: sanitized.whatsapp,
        },
      });

      if (tx.auditLog?.create) {
        await tx.auditLog.create({
          data: {
            userId: actor.userId,
            action: "STORE_INVOICE_SETTINGS_UPDATED",
            entityType: "STORE_INVOICE_SETTING",
            entityId: store.id,
            oldValues: previousSetting
              ? JSON.stringify({
                  storeAddress: previousSetting.storeAddress,
                  phone: previousSetting.phone,
                  whatsapp: previousSetting.whatsapp,
                  email: previousSetting.email,
                  website: previousSetting.website,
                  receiptHeaderMessage: previousSetting.receiptHeaderMessage,
                  receiptFooterMessage: previousSetting.receiptFooterMessage,
                  showInvoiceBarcode: previousSetting.showInvoiceBarcode,
                  showCashierName: previousSetting.showCashierName,
                  showCustomerName: previousSetting.showCustomerName,
                  policyTerms: previousSetting.policyTerms,
                })
              : null,
            newValues: JSON.stringify(sanitized),
          },
        });
      }

      return savedSetting;
    });

    const companySettings = await settingsService.getSettings(companyId);
    const refreshedStore = {
      ...store,
      address: sanitized.storeAddress,
      phone: sanitized.phone,
      whatsapp: sanitized.whatsapp,
    };

    return buildEffectiveStoreInvoiceSettings(refreshedStore, updated, companySettings);
  }

  /**
   * Builds an immutable store invoice presentation snapshot at sale creation time.
   * Never throws if optional mocked tables are absent in unit tests.
   */
  async resolveSaleInvoiceSnapshot(
    tx: any,
    companyId: string,
    storeId: string,
    preloadedStore?: any
  ): Promise<{
    storeAddressSnapshot: string | null;
    storePhoneSnapshot: string | null;
    storeWhatsappSnapshot: string | null;
    invoiceSettingsSnapshot: string;
    invoiceSettings: {
      storeId: string;
      storeName: string;
      storeAddress: string;
      phone: string;
      whatsapp: string;
      email: string;
      website: string;
      logo: string;
      receiptHeaderMessage: string;
      receiptFooterMessage: string;
      showInvoiceBarcode: boolean;
      showCashierName: boolean;
      showCustomerName: boolean;
      policyTerms: string;
    };
  }> {
    let storeRecord = preloadedStore || null;
    if (!storeRecord && tx.store?.findFirst) {
      storeRecord = await tx.store.findFirst({
        where: { id: storeId, companyId },
        select: { id: true, name: true, code: true, address: true, phone: true, whatsapp: true },
      });
    }

    let storeSetting: any = null;
    if (tx.storeInvoiceSetting?.findUnique) {
      try {
        storeSetting = await tx.storeInvoiceSetting.findUnique({
          where: { storeId },
        });
      } catch {
        storeSetting = null;
      }
    }

    let companySettings: any = null;
    try {
      if (tx.setting?.findMany) {
        const rows = await tx.setting.findMany({ where: { companyId, group: "BUSINESS" } });
        if (Array.isArray(rows) && rows.length > 0) {
          companySettings = {};
          for (const r of rows) {
            try {
              companySettings[r.key] = JSON.parse(r.value);
            } catch {
              companySettings[r.key] = r.value;
            }
          }
        }
      }
    } catch {
      companySettings = null;
    }

    const effective = buildEffectiveStoreInvoiceSettings(
      storeRecord || { id: storeId, name: "", code: "", address: null, phone: null, whatsapp: null },
      storeSetting,
      companySettings
    );

    const snapshotObj = {
      storeId: effective.storeId,
      storeName: effective.storeName,
      storeAddress: effective.storeAddress,
      phone: effective.phone,
      whatsapp: effective.whatsapp,
      email: effective.email,
      website: effective.website,
      logo: effective.logo,
      receiptHeaderMessage: effective.receiptHeaderMessage,
      receiptFooterMessage: effective.receiptFooterMessage,
      showInvoiceBarcode: effective.showInvoiceBarcode,
      showCashierName: effective.showCashierName,
      showCustomerName: effective.showCustomerName,
      policyTerms: effective.policyTerms,
    };

    return {
      storeAddressSnapshot: effective.storeAddress || null,
      storePhoneSnapshot: effective.phone || null,
      storeWhatsappSnapshot: effective.whatsapp || null,
      invoiceSettingsSnapshot: JSON.stringify(snapshotObj),
      invoiceSettings: snapshotObj,
    };
  }
}

export const storeInvoiceSettingsService = new StoreInvoiceSettingsService();
