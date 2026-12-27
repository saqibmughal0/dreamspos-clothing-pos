import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import {
  formatPricingCategoryLabel,
  normalizePricingCategory,
  PricingCategoryCode,
  tryNormalizePricingCategory,
} from "../../utils/customerPricing";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../utils/errors";

export const PRICING_CATEGORY_RESTRICTED_ERROR =
  "This customer pricing category is not permitted for your branch.";

export const AVAILABLE_PRICING_CATEGORIES: Array<{
  code: PricingCategoryCode;
  label: string;
}> = [
  { code: "SUPER_WHOLESALE", label: "Super Wholesale" },
  { code: "WHOLESALE", label: "Wholesale" },
  { code: "WALK_IN", label: "Retail / Walk-in" },
];

const VALID_CATEGORY_CODES = new Set<PricingCategoryCode>(
  AVAILABLE_PRICING_CATEGORIES.map((c) => c.code)
);

const SETTING_GROUP = "BUSINESS";
const SETTING_KEY = "branchPricingAccess";

export interface BranchPricingAccessActor {
  id: string;
  name?: string | null;
  email?: string | null;
  role: string;
  storeId?: string | null;
}

export interface EffectiveBranchPricingAccess {
  featureEnabled: boolean;
  restricted: boolean;
  unrestrictedReason: string | null;
  storeId: string | null;
  storeName: string | null;
  roleName: string;
  ruleId: string | null;
  allowedCategories: PricingCategoryCode[];
  defaultCategory: PricingCategoryCode;
  availableCategories: Array<{ code: PricingCategoryCode; label: string }>;
}

function parseAllowedCategoriesJson(raw: string | null | undefined): PricingCategoryCode[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: PricingCategoryCode[] = [];
    for (const item of parsed) {
      const norm = tryNormalizePricingCategory(item);
      if (norm && VALID_CATEGORY_CODES.has(norm) && !out.includes(norm)) {
        out.push(norm);
      }
    }
    return out;
  } catch {
    return [];
  }
}

function validateAndNormalizeRuleCategories(
  allowedRaw: unknown,
  defaultRaw: unknown
): { allowedCategories: PricingCategoryCode[]; defaultCategory: PricingCategoryCode } {
  if (!Array.isArray(allowedRaw) || allowedRaw.length === 0) {
    throw new BadRequestError("At least one pricing category must be allowed for a branch access rule.");
  }

  const allowedCategories: PricingCategoryCode[] = [];
  for (const item of allowedRaw) {
    const norm = tryNormalizePricingCategory(item);
    if (!norm || !VALID_CATEGORY_CODES.has(norm)) {
      throw new BadRequestError(`Invalid or inactive pricing category: "${String(item)}".`);
    }
    if (!allowedCategories.includes(norm)) {
      allowedCategories.push(norm);
    }
  }

  if (allowedCategories.length === 0) {
    throw new BadRequestError("At least one valid pricing category must be selected.");
  }

  const defaultCategory = tryNormalizePricingCategory(defaultRaw);
  if (!defaultCategory || !VALID_CATEGORY_CODES.has(defaultCategory)) {
    throw new BadRequestError("Default pricing category must be a valid pricing category.");
  }
  if (!allowedCategories.includes(defaultCategory)) {
    throw new BadRequestError(
      `Default pricing category (${formatPricingCategoryLabel(defaultCategory)}) must belong to the allowed pricing categories.`
    );
  }

  return { allowedCategories, defaultCategory };
}

function serializeRule(r: any) {
  const allowedCategories = parseAllowedCategoriesJson(r.allowedCategories);
  const defaultCategory = normalizePricingCategory(r.defaultCategory);
  return {
    id: r.id,
    companyId: r.companyId,
    storeId: r.storeId,
    storeName: r.store?.name || "Unknown Branch",
    storeCode: r.store?.code || "",
    roleId: r.roleId,
    roleName: r.role?.name || "CASHIER",
    allowedCategories,
    allowedCategoryLabels: allowedCategories.map((c) => formatPricingCategoryLabel(c)),
    defaultCategory,
    defaultCategoryLabel: formatPricingCategoryLabel(defaultCategory),
    isActive: Boolean(r.isActive),
    updatedById: r.updatedById || null,
    updatedByName: r.updatedBy?.name || r.updatedBy?.email || null,
    createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
    updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
  };
}

export class BranchPricingAccessService {
  async isFeatureEnabled(companyId: string): Promise<boolean> {
    try {
      const rec = await prisma.setting.findUnique({
        where: {
          companyId_group_key: {
            companyId,
            group: SETTING_GROUP,
            key: SETTING_KEY,
          },
        },
      });
      if (!rec?.value) return false;
      const parsed = JSON.parse(rec.value);
      return Boolean(parsed && parsed.enabled === true);
    } catch {
      return false;
    }
  }

  async getAdminConfig(companyId: string) {
    const [enabled, rules, stores, roles] = await Promise.all([
      this.isFeatureEnabled(companyId),
      (prisma as any).branchPricingAccessRule.findMany({
        where: { companyId },
        include: {
          store: { select: { id: true, name: true, code: true, isActive: true } },
          role: { select: { id: true, name: true, isSystem: true } },
          updatedBy: { select: { id: true, name: true, email: true } },
        },
        orderBy: [{ store: { name: "asc" } }, { role: { name: "asc" } }],
      }),
      prisma.store.findMany({
        where: { companyId, isActive: true },
        select: { id: true, name: true, code: true },
        orderBy: { name: "asc" },
      }),
      prisma.role.findMany({
        select: { id: true, name: true, description: true, isSystem: true },
        orderBy: { name: "asc" },
      }),
    ]);

    // Super Admin always retains unrestricted access, so exclude SUPER_ADMIN from selectable restricted roles
    const selectableRoles = roles.filter(
      (r) => String(r.name || "").toUpperCase() !== UserRole.SUPER_ADMIN
    );

    return {
      enabled,
      rules: rules.map(serializeRule),
      availableStores: stores,
      availableRoles: selectableRoles,
      availableCategories: AVAILABLE_PRICING_CATEGORIES,
    };
  }

  async setFeatureEnabled(companyId: string, enabled: boolean, actor: BranchPricingAccessActor) {
    const prevEnabled = await this.isFeatureEnabled(companyId);
    const nextEnabled = Boolean(enabled);

    await prisma.setting.upsert({
      where: {
        companyId_group_key: {
          companyId,
          group: SETTING_GROUP,
          key: SETTING_KEY,
        },
      },
      create: {
        companyId,
        group: SETTING_GROUP,
        key: SETTING_KEY,
        value: JSON.stringify({ enabled: nextEnabled }),
      },
      update: {
        value: JSON.stringify({ enabled: nextEnabled }),
      },
    });

    if (prevEnabled !== nextEnabled && (prisma as any).auditLog?.create) {
      await (prisma as any).auditLog
        .create({
          data: {
            userId: actor.id,
            action: nextEnabled
              ? "BRANCH_PRICING_ACCESS_ENABLED"
              : "BRANCH_PRICING_ACCESS_DISABLED",
            entityType: "SETTING",
            entityId: `${companyId}:${SETTING_KEY}`,
            oldValues: JSON.stringify({
              enabled: prevEnabled,
              administratorId: actor.id,
              administratorName: actor.name || actor.email || "Administrator",
            }),
            newValues: JSON.stringify({
              enabled: nextEnabled,
              administratorId: actor.id,
              administratorName: actor.name || actor.email || "Administrator",
              timestamp: new Date().toISOString(),
            }),
          },
        })
        .catch(() => {});
    }

    return this.getAdminConfig(companyId);
  }

  async createRule(
    companyId: string,
    input: {
      storeId: string;
      roleId: string;
      allowedCategories: unknown;
      defaultCategory: unknown;
      isActive?: boolean;
    },
    actor: BranchPricingAccessActor
  ) {
    const storeId = String(input.storeId || "").trim();
    const roleId = String(input.roleId || "").trim();
    if (!storeId) throw new BadRequestError("Store / Branch is required.");
    if (!roleId) throw new BadRequestError("Applicable role is required.");

    const [store, role] = await Promise.all([
      prisma.store.findFirst({ where: { id: storeId, companyId }, select: { id: true, name: true, code: true } }),
      prisma.role.findUnique({ where: { id: roleId }, select: { id: true, name: true } }),
    ]);
    if (!store) throw new NotFoundError("Selected store / branch was not found for your company.");
    if (!role) throw new NotFoundError("Selected user role was not found.");
    if (String(role.name || "").toUpperCase() === UserRole.SUPER_ADMIN) {
      throw new BadRequestError("Super Admin always retains unrestricted pricing category access.");
    }

    const { allowedCategories, defaultCategory } = validateAndNormalizeRuleCategories(
      input.allowedCategories,
      input.defaultCategory
    );

    const existing = await (prisma as any).branchPricingAccessRule.findUnique({
      where: { companyId_storeId_roleId: { companyId, storeId, roleId } },
    });
    if (existing) {
      throw new ConflictError(
        `A pricing category access rule already exists for branch "${store.name}" and role "${role.name}". Edit the existing rule instead.`
      );
    }

    const created = await (prisma as any).branchPricingAccessRule.create({
      data: {
        companyId,
        storeId,
        roleId,
        allowedCategories: JSON.stringify(allowedCategories),
        defaultCategory,
        isActive: input.isActive !== undefined ? Boolean(input.isActive) : true,
        updatedById: actor.id,
      },
      include: {
        store: { select: { id: true, name: true, code: true } },
        role: { select: { id: true, name: true } },
        updatedBy: { select: { id: true, name: true, email: true } },
      },
    });

    if ((prisma as any).auditLog?.create) {
      await (prisma as any).auditLog
        .create({
          data: {
            userId: actor.id,
            action: "BRANCH_PRICING_ACCESS_RULE_CREATED",
            entityType: "BRANCH_PRICING_ACCESS_RULE",
            entityId: created.id,
            oldValues: null,
            newValues: JSON.stringify({
              administratorId: actor.id,
              administratorName: actor.name || actor.email || "Administrator",
              storeId: store.id,
              branchName: store.name,
              roleId: role.id,
              roleName: role.name,
              previousAllowedCategories: null,
              updatedAllowedCategories: allowedCategories,
              defaultCategory,
              isActive: created.isActive,
              timestamp: new Date().toISOString(),
            }),
          },
        })
        .catch(() => {});
    }

    return serializeRule(created);
  }

  async updateRule(
    companyId: string,
    ruleId: string,
    input: {
      storeId?: string;
      roleId?: string;
      allowedCategories: unknown;
      defaultCategory: unknown;
      isActive?: boolean;
    },
    actor: BranchPricingAccessActor
  ) {
    const existing = await (prisma as any).branchPricingAccessRule.findFirst({
      where: { id: ruleId, companyId },
      include: {
        store: { select: { id: true, name: true, code: true } },
        role: { select: { id: true, name: true } },
      },
    });
    if (!existing) throw new NotFoundError("Branch pricing access rule not found.");

    const nextStoreId = input.storeId ? String(input.storeId).trim() : existing.storeId;
    const nextRoleId = input.roleId ? String(input.roleId).trim() : existing.roleId;

    const [store, role] = await Promise.all([
      prisma.store.findFirst({ where: { id: nextStoreId, companyId }, select: { id: true, name: true, code: true } }),
      prisma.role.findUnique({ where: { id: nextRoleId }, select: { id: true, name: true } }),
    ]);
    if (!store) throw new NotFoundError("Selected store / branch was not found for your company.");
    if (!role) throw new NotFoundError("Selected user role was not found.");
    if (String(role.name || "").toUpperCase() === UserRole.SUPER_ADMIN) {
      throw new BadRequestError("Super Admin always retains unrestricted pricing category access.");
    }

    if (nextStoreId !== existing.storeId || nextRoleId !== existing.roleId) {
      const dup = await (prisma as any).branchPricingAccessRule.findUnique({
        where: { companyId_storeId_roleId: { companyId, storeId: nextStoreId, roleId: nextRoleId } },
      });
      if (dup && dup.id !== ruleId) {
        throw new ConflictError(
          `A pricing category access rule already exists for branch "${store.name}" and role "${role.name}".`
        );
      }
    }

    const { allowedCategories, defaultCategory } = validateAndNormalizeRuleCategories(
      input.allowedCategories,
      input.defaultCategory
    );

    const prevAllowed = parseAllowedCategoriesJson(existing.allowedCategories);
    const updated = await (prisma as any).branchPricingAccessRule.update({
      where: { id: ruleId },
      data: {
        storeId: nextStoreId,
        roleId: nextRoleId,
        allowedCategories: JSON.stringify(allowedCategories),
        defaultCategory,
        isActive: input.isActive !== undefined ? Boolean(input.isActive) : existing.isActive,
        updatedById: actor.id,
      },
      include: {
        store: { select: { id: true, name: true, code: true } },
        role: { select: { id: true, name: true } },
        updatedBy: { select: { id: true, name: true, email: true } },
      },
    });

    if ((prisma as any).auditLog?.create) {
      await (prisma as any).auditLog
        .create({
          data: {
            userId: actor.id,
            action: "BRANCH_PRICING_ACCESS_RULE_UPDATED",
            entityType: "BRANCH_PRICING_ACCESS_RULE",
            entityId: updated.id,
            oldValues: JSON.stringify({
              storeId: existing.storeId,
              branchName: existing.store?.name,
              roleId: existing.roleId,
              roleName: existing.role?.name,
              previousAllowedCategories: prevAllowed,
              defaultCategory: existing.defaultCategory,
              isActive: existing.isActive,
            }),
            newValues: JSON.stringify({
              administratorId: actor.id,
              administratorName: actor.name || actor.email || "Administrator",
              storeId: store.id,
              branchName: store.name,
              roleId: role.id,
              roleName: role.name,
              previousAllowedCategories: prevAllowed,
              updatedAllowedCategories: allowedCategories,
              defaultCategory,
              isActive: updated.isActive,
              timestamp: new Date().toISOString(),
            }),
          },
        })
        .catch(() => {});
    }

    return serializeRule(updated);
  }

  async deleteRule(companyId: string, ruleId: string, actor: BranchPricingAccessActor) {
    const existing = await (prisma as any).branchPricingAccessRule.findFirst({
      where: { id: ruleId, companyId },
      include: {
        store: { select: { id: true, name: true } },
        role: { select: { id: true, name: true } },
      },
    });
    if (!existing) throw new NotFoundError("Branch pricing access rule not found.");

    const prevAllowed = parseAllowedCategoriesJson(existing.allowedCategories);
    await (prisma as any).branchPricingAccessRule.delete({ where: { id: ruleId } });

    if ((prisma as any).auditLog?.create) {
      await (prisma as any).auditLog
        .create({
          data: {
            userId: actor.id,
            action: "BRANCH_PRICING_ACCESS_RULE_DELETED",
            entityType: "BRANCH_PRICING_ACCESS_RULE",
            entityId: existing.id,
            oldValues: JSON.stringify({
              administratorId: actor.id,
              administratorName: actor.name || actor.email || "Administrator",
              storeId: existing.storeId,
              branchName: existing.store?.name,
              roleId: existing.roleId,
              roleName: existing.role?.name,
              previousAllowedCategories: prevAllowed,
              updatedAllowedCategories: null,
              timestamp: new Date().toISOString(),
            }),
          },
        })
        .catch(() => {});
    }

    return { deleted: true, id: ruleId };
  }

  /**
   * Resolves effective pricing category access for an authenticated user and active store/branch.
   * - Super Admin ALWAYS has unrestricted access.
   * - When the feature toggle is OFF, all categories remain allowed.
   * - When ON, looks up the active rule for (companyId, resolvedStoreId, userRole).
   * - Branches without an active rule retain unrestricted access.
   */
  async getEffectiveAccessForUser(
    companyId: string,
    actor: { id?: string; role: string; storeId?: string | null },
    requestedStoreId?: string | null
  ): Promise<EffectiveBranchPricingAccess> {
    const roleUpper = String(actor.role || "").trim().toUpperCase();
    const allCodes = AVAILABLE_PRICING_CATEGORIES.map((c) => c.code);

    const makeUnrestricted = (
      featureEnabled: boolean,
      reason: string,
      storeId: string | null = null,
      storeName: string | null = null
    ): EffectiveBranchPricingAccess => ({
      featureEnabled,
      restricted: false,
      unrestrictedReason: reason,
      storeId,
      storeName,
      roleName: roleUpper,
      ruleId: null,
      allowedCategories: allCodes,
      defaultCategory: "WALK_IN",
      availableCategories: AVAILABLE_PRICING_CATEGORIES,
    });

    const featureEnabled = await this.isFeatureEnabled(companyId);

    if (roleUpper === UserRole.SUPER_ADMIN) {
      return makeUnrestricted(featureEnabled, "SUPER_ADMIN_UNRESTRICTED", requestedStoreId || actor.storeId || null);
    }

    if (!featureEnabled) {
      return makeUnrestricted(false, "FEATURE_DISABLED", requestedStoreId || actor.storeId || null);
    }

    // Resolve authoritative active branch:
    // 1. Explicit active register/transaction storeId if supplied
    // 2. Otherwise user's currently open cash register session storeId (for multi-branch users)
    // 3. Otherwise user's assigned storeId
    let effectiveStoreId: string | null = requestedStoreId || null;
    if (!effectiveStoreId && actor.id && (prisma as any).cashRegisterSession?.findFirst) {
      try {
        const openSession = await prisma.cashRegisterSession.findFirst({
          where: { userId: actor.id, status: "OPEN", register: { store: { companyId } } },
          select: { register: { select: { storeId: true } } },
          orderBy: { openedAt: "desc" },
        });
        if (openSession?.register?.storeId) {
          effectiveStoreId = openSession.register.storeId;
        }
      } catch {
        // fallback to actor.storeId
      }
    }
    if (!effectiveStoreId) {
      effectiveStoreId = actor.storeId || null;
    }

    if (!effectiveStoreId) {
      return makeUnrestricted(true, "NO_ACTIVE_BRANCH", null);
    }

    if (!(prisma as any).branchPricingAccessRule?.findFirst) {
      return makeUnrestricted(true, "NO_ACTIVE_RULE", effectiveStoreId);
    }

    const rule = await (prisma as any).branchPricingAccessRule.findFirst({
      where: {
        companyId,
        storeId: effectiveStoreId,
        isActive: true,
        role: { name: roleUpper },
      },
      include: {
        store: { select: { id: true, name: true } },
        role: { select: { id: true, name: true } },
      },
    });

    if (!rule) {
      return makeUnrestricted(true, "NO_ACTIVE_RULE", effectiveStoreId);
    }

    const allowedCategories = parseAllowedCategoriesJson(rule.allowedCategories);
    if (allowedCategories.length === 0) {
      return makeUnrestricted(true, "EMPTY_RULE_FALLBACK", effectiveStoreId, rule.store?.name || null);
    }

    const defaultCategory = allowedCategories.includes(normalizePricingCategory(rule.defaultCategory))
      ? normalizePricingCategory(rule.defaultCategory)
      : allowedCategories[0];

    return {
      featureEnabled: true,
      restricted: allowedCategories.length < allCodes.length,
      unrestrictedReason: null,
      storeId: effectiveStoreId,
      storeName: rule.store?.name || null,
      roleName: roleUpper,
      ruleId: rule.id,
      allowedCategories,
      defaultCategory,
      availableCategories: AVAILABLE_PRICING_CATEGORIES.filter((c) => allowedCategories.includes(c.code)),
    };
  }

  /**
   * Authoritative server-side enforcement guard for POS checkout, Sales, Sales Orders, and Quotations.
   * Throws HTTP 403 Forbidden if the requested pricing category is not allowed for the user's role and active branch.
   */
  async assertPricingCategoryAllowed(
    companyId: string,
    actor: { id?: string; role: string; storeId?: string | null },
    requestedStoreId: string | null | undefined,
    pricingCategory: PricingCategoryCode
  ): Promise<EffectiveBranchPricingAccess> {
    const access = await this.getEffectiveAccessForUser(companyId, actor, requestedStoreId);
    if (access.featureEnabled && !access.allowedCategories.includes(pricingCategory)) {
      throw new ForbiddenError(PRICING_CATEGORY_RESTRICTED_ERROR);
    }
    return access;
  }
}

export const branchPricingAccessService = new BranchPricingAccessService();
