import fs from "fs";
import path from "path";
import { prisma } from "@dreamspos/database";
import { APP_VERSION_INFO, compareSemver, isValidSemver } from "@dreamspos/shared";
import { config } from "../../config";
import { BadRequestError, ConflictError, NotFoundError } from "../../utils/errors";
import { parseKarachiDateRange } from "../finance/finance.service";

const VALID_RELEASE_TYPES = new Set(["MAJOR", "MINOR", "PATCH"]);
const VALID_CHANNELS = new Set(["STABLE", "BETA", "DEVELOPMENT"]);
const VALID_STATUSES = new Set(["DRAFT", "PUBLISHED", "ARCHIVED"]);

function resolveBackendBuildDate(): string | null {
  if (process.env.ALFAPOS_BUILD_DATE) {
    return process.env.ALFAPOS_BUILD_DATE;
  }
  try {
    const serverEntry = path.resolve(__dirname, "../../server.js");
    if (fs.existsSync(serverEntry)) {
      return fs.statSync(serverEntry).mtime.toISOString();
    }
    const tsEntry = path.resolve(__dirname, "../../server.ts");
    if (fs.existsSync(tsEntry)) {
      return fs.statSync(tsEntry).mtime.toISOString();
    }
  } catch {
    // Non-fatal
  }
  return null;
}

function serializeRelease(r: any) {
  return {
    id: r.id,
    versionNumber: r.versionNumber,
    title: r.title,
    releaseType: r.releaseType,
    releaseDate: r.releaseDate ? new Date(r.releaseDate).toISOString() : null,
    releaseChannel: r.releaseChannel,
    status: r.status,
    newFeatures: r.newFeatures || "",
    improvements: r.improvements || "",
    bugFixes: r.bugFixes || "",
    additionalNotes: r.additionalNotes || "",
    createdById: r.createdById || null,
    createdByName: r.createdByName || "System",
    publishedById: r.publishedById || null,
    publishedByName: r.publishedByName || null,
    publishedAt: r.publishedAt ? new Date(r.publishedAt).toISOString() : null,
    archivedAt: r.archivedAt ? new Date(r.archivedAt).toISOString() : null,
    createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
    updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
  };
}

export class VersionControlService {
  /**
   * Prepares an initial ALFAPOS v1.0.0 DRAFT release (never auto-published)
   * only when no release records exist yet.
   */
  async ensureInitialDraftRelease(): Promise<void> {
    if (!(prisma as any).softwareRelease?.count) return;
    const existingCount = await (prisma as any).softwareRelease.count();
    if (existingCount > 0) return;

    try {
      await (prisma as any).softwareRelease.create({
        data: {
          versionNumber: APP_VERSION_INFO.version,
          title: "ALFAPOS v1.0.0 — Initial Production Release",
          releaseType: "MAJOR",
          releaseDate: new Date(`${APP_VERSION_INFO.releaseDate}T00:00:00.000+05:00`),
          releaseChannel: "STABLE",
          status: "DRAFT",
          newFeatures: [
            "Point of Sale (POS) billing with barcode scanning, multi-method payments, split payments, held orders, and thermal receipts.",
            "Customer-Based Pricing & Discount Control (Super Wholesale, Wholesale, Retail / Walk-in) with category discount floors.",
            "Multi-branch Inventory, Stock Transfer (with Draft Edit/Delete & Valuation Slip), Stock Receiving (with Physical Receiver tracking & Receiving Slip), Stock Count / Audit, Damaged & Missing Stock.",
            "Sales Orders, Quotations with Place Order & Payment checkout, Credit Sales, Customer Credit Ledger, and Sales Returns & Clothing Exchanges.",
            "Finance & Accounts (Expenses, Income, Bank Accounts, Money Transfer, Account Statement, Balance Sheet, Trial Balance, Cash Flow) and Cash Register Shift Reconciliation with live cash variance and automatic cash expense deduction.",
            "Role-Based Access Control (Super Admin, Admin, Store Manager, Cashier, Accountant, Inventory, Supervisor) with Central (All Stores) and branch-scoped access.",
            "Version Control, Backup & Restore, Settings Reset, and Factory Reset System Maintenance module.",
          ].join("\n"),
          improvements: [
            "Dedicated Asia/Karachi timezone date range filters across Sales, Stock Transfer, Stock Count, Expenses, and Account Statement.",
            "Isolated print layouts for Barcode labels, QR Code labels, Stock Transfer Slips, Stock Receiving Slips, and POS Today's Sale / Profit summaries.",
            "Store-wise Invoice Settings and Smart Product Deletion protecting historical transactions.",
          ].join("\n"),
          bugFixes: [
            "Eliminated stock addition inflation from Today's Profit net calculation.",
            "Prevented archived product SKU/barcode conflicts and resolved POS cart horizontal overflow.",
          ].join("\n"),
          additionalNotes:
            "Initial baseline draft prepared from verified ALFAPOS v1.0.0 modules. Review and publish when ready.",
          createdByName: "System Initialization",
        },
      });
    } catch {
      // Ignore race condition on unique version_number
    }
  }

  async getOverview() {
    await this.ensureInitialDraftRelease();

    const publishedReleases = (prisma as any).softwareRelease?.findMany
      ? await (prisma as any).softwareRelease.findMany({
          where: { status: "PUBLISHED" },
          orderBy: { releaseDate: "desc" },
        })
      : [];

    const sortedPublished = [...publishedReleases].sort((a, b) =>
      compareSemver(b.versionNumber, a.versionNumber)
    );
    const latestPublished = sortedPublished[0] ? serializeRelease(sortedPublished[0]) : null;
    const recentPublished = sortedPublished.slice(0, 5).map(serializeRelease);

    const totalReleases = (prisma as any).softwareRelease?.count
      ? await (prisma as any).softwareRelease.count()
      : 0;
    const draftCount = (prisma as any).softwareRelease?.count
      ? await (prisma as any).softwareRelease.count({ where: { status: "DRAFT" } })
      : 0;

    return {
      softwareName: APP_VERSION_INFO.softwareName,
      installedVersion: APP_VERSION_INFO.version,
      backendVersion: APP_VERSION_INFO.version,
      releaseChannel: APP_VERSION_INFO.releaseChannel,
      releaseType: APP_VERSION_INFO.releaseType,
      environment: config.env || "development",
      releaseDate: APP_VERSION_INFO.releaseDate,
      buildDate: resolveBackendBuildDate(),
      lastUpdateDate: latestPublished?.publishedAt || APP_VERSION_INFO.releaseDate,
      developerBranding: APP_VERSION_INFO.developerBranding,
      stats: {
        totalReleases,
        publishedCount: sortedPublished.length,
        draftCount,
      },
      latestPublishedRelease: latestPublished,
      recentReleases: recentPublished,
    };
  }

  async listReleases(
    filters: {
      search?: string;
      releaseType?: string;
      status?: string;
      fromDate?: string;
      toDate?: string;
      page?: number;
      limit?: number;
    },
    isSuperAdmin: boolean
  ) {
    await this.ensureInitialDraftRelease();

    const page = Math.max(1, Number(filters.page || 1));
    const limit = Math.min(200, Math.max(1, Number(filters.limit || 20)));
    const skip = (page - 1) * limit;

    const where: any = {};
    if (!isSuperAdmin) {
      where.status = "PUBLISHED";
    } else if (filters.status && filters.status !== "ALL") {
      const st = String(filters.status).trim().toUpperCase();
      if (!VALID_STATUSES.has(st)) {
        throw new BadRequestError("Invalid release status filter.");
      }
      where.status = st;
    }

    if (filters.releaseType && filters.releaseType !== "ALL") {
      const rt = String(filters.releaseType).trim().toUpperCase();
      if (!VALID_RELEASE_TYPES.has(rt)) {
        throw new BadRequestError("Invalid release type filter.");
      }
      where.releaseType = rt;
    }

    const search = typeof filters.search === "string" ? filters.search.trim() : "";
    if (search) {
      where.OR = [
        { versionNumber: { contains: search } },
        { title: { contains: search } },
      ];
    }

    const dateRange = parseKarachiDateRange(filters.fromDate, filters.toDate);
    if (dateRange.gte || dateRange.lte) {
      where.releaseDate = {
        ...(dateRange.gte ? { gte: dateRange.gte } : {}),
        ...(dateRange.lte ? { lte: dateRange.lte } : {}),
      };
    }

    const [rows, total] = await Promise.all([
      (prisma as any).softwareRelease.findMany({
        where,
        orderBy: [{ releaseDate: "desc" }, { createdAt: "desc" }],
        skip,
        take: limit,
      }),
      (prisma as any).softwareRelease.count({ where }),
    ]);

    return {
      items: rows.map(serializeRelease),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async listWhatsNew() {
    await this.ensureInitialDraftRelease();
    const rows = await (prisma as any).softwareRelease.findMany({
      where: { status: "PUBLISHED" },
    });
    rows.sort((a: any, b: any) => compareSemver(b.versionNumber, a.versionNumber));
    return {
      installedVersion: APP_VERSION_INFO.version,
      items: rows.map(serializeRelease),
    };
  }

  async getReleaseById(id: string, isSuperAdmin: boolean) {
    const row = await (prisma as any).softwareRelease.findUnique({ where: { id } });
    if (!row) throw new NotFoundError("Software release not found.");
    if (!isSuperAdmin && row.status !== "PUBLISHED") {
      throw new NotFoundError("Software release not found.");
    }
    return serializeRelease(row);
  }

  async createRelease(
    input: {
      versionNumber: string;
      title: string;
      releaseType?: string;
      releaseDate?: string;
      releaseChannel?: string;
      newFeatures?: string;
      improvements?: string;
      bugFixes?: string;
      additionalNotes?: string;
    },
    actor: { id: string; name?: string | null; email?: string | null }
  ) {
    const versionNumber = String(input.versionNumber || "").trim();
    if (!isValidSemver(versionNumber)) {
      throw new BadRequestError("Version number must follow Semantic Versioning format (e.g. 1.0.0, 1.1.0, 1.0.1).");
    }
    const title = String(input.title || "").trim();
    if (title.length < 3) {
      throw new BadRequestError("Release title is required (minimum 3 characters).");
    }
    const releaseType = String(input.releaseType || "MINOR").trim().toUpperCase();
    if (!VALID_RELEASE_TYPES.has(releaseType)) {
      throw new BadRequestError("Release type must be MAJOR, MINOR, or PATCH.");
    }
    const releaseChannel = String(input.releaseChannel || "STABLE").trim().toUpperCase();
    if (!VALID_CHANNELS.has(releaseChannel)) {
      throw new BadRequestError("Release channel must be STABLE, BETA, or DEVELOPMENT.");
    }
    const releaseDate = input.releaseDate ? new Date(input.releaseDate) : new Date();
    if (Number.isNaN(releaseDate.getTime())) {
      throw new BadRequestError("Release date is invalid.");
    }

    const dup = await (prisma as any).softwareRelease.findUnique({
      where: { versionNumber },
    });
    if (dup) {
      throw new ConflictError(`Version "${versionNumber}" already exists in Release History.`);
    }

    const created = await (prisma as any).softwareRelease.create({
      data: {
        versionNumber,
        title,
        releaseType,
        releaseDate,
        releaseChannel,
        status: "DRAFT",
        newFeatures: input.newFeatures ? String(input.newFeatures).trim() : null,
        improvements: input.improvements ? String(input.improvements).trim() : null,
        bugFixes: input.bugFixes ? String(input.bugFixes).trim() : null,
        additionalNotes: input.additionalNotes ? String(input.additionalNotes).trim() : null,
        createdById: actor.id,
        createdByName: actor.name || actor.email || "Super Admin",
      },
    });

    if ((prisma as any).auditLog?.create) {
      await (prisma as any).auditLog
        .create({
          data: {
            userId: actor.id,
            action: "RELEASE_CREATED",
            entityType: "SOFTWARE_RELEASE",
            entityId: created.id,
            newValues: JSON.stringify({ versionNumber, title, releaseType, releaseChannel, status: "DRAFT" }),
          },
        })
        .catch(() => {});
    }

    return serializeRelease(created);
  }

  async updateDraftRelease(
    id: string,
    input: Partial<{
      versionNumber: string;
      title: string;
      releaseType: string;
      releaseDate: string;
      releaseChannel: string;
      newFeatures: string;
      improvements: string;
      bugFixes: string;
      additionalNotes: string;
    }>,
    actor: { id: string; name?: string | null; email?: string | null }
  ) {
    const existing = await (prisma as any).softwareRelease.findUnique({ where: { id } });
    if (!existing) throw new NotFoundError("Software release not found.");
    if (existing.status !== "DRAFT") {
      throw new ConflictError(
        `Only DRAFT releases can be edited. Release v${existing.versionNumber} is currently ${existing.status}.`
      );
    }

    const data: any = {};
    if (input.versionNumber !== undefined) {
      const v = String(input.versionNumber).trim();
      if (!isValidSemver(v)) {
        throw new BadRequestError("Version number must follow Semantic Versioning (e.g. 1.0.0).");
      }
      if (v !== existing.versionNumber) {
        const dup = await (prisma as any).softwareRelease.findUnique({ where: { versionNumber: v } });
        if (dup) throw new ConflictError(`Version "${v}" already exists.`);
      }
      data.versionNumber = v;
    }
    if (input.title !== undefined) {
      const t = String(input.title).trim();
      if (t.length < 3) throw new BadRequestError("Release title must be at least 3 characters.");
      data.title = t;
    }
    if (input.releaseType !== undefined) {
      const rt = String(input.releaseType).trim().toUpperCase();
      if (!VALID_RELEASE_TYPES.has(rt)) throw new BadRequestError("Invalid release type.");
      data.releaseType = rt;
    }
    if (input.releaseChannel !== undefined) {
      const ch = String(input.releaseChannel).trim().toUpperCase();
      if (!VALID_CHANNELS.has(ch)) throw new BadRequestError("Invalid release channel.");
      data.releaseChannel = ch;
    }
    if (input.releaseDate !== undefined) {
      const d = new Date(input.releaseDate);
      if (Number.isNaN(d.getTime())) throw new BadRequestError("Invalid release date.");
      data.releaseDate = d;
    }
    if (input.newFeatures !== undefined) data.newFeatures = String(input.newFeatures || "").trim() || null;
    if (input.improvements !== undefined) data.improvements = String(input.improvements || "").trim() || null;
    if (input.bugFixes !== undefined) data.bugFixes = String(input.bugFixes || "").trim() || null;
    if (input.additionalNotes !== undefined) data.additionalNotes = String(input.additionalNotes || "").trim() || null;

    const updated = await (prisma as any).softwareRelease.update({
      where: { id: existing.id },
      data,
    });

    if ((prisma as any).auditLog?.create) {
      await (prisma as any).auditLog
        .create({
          data: {
            userId: actor.id,
            action: "RELEASE_UPDATED",
            entityType: "SOFTWARE_RELEASE",
            entityId: updated.id,
            oldValues: JSON.stringify({ versionNumber: existing.versionNumber, title: existing.title }),
            newValues: JSON.stringify({ versionNumber: updated.versionNumber, title: updated.title }),
          },
        })
        .catch(() => {});
    }

    return serializeRelease(updated);
  }

  async publishRelease(
    id: string,
    companyId: string,
    actor: { id: string; name?: string | null; email?: string | null }
  ) {
    const existing = await (prisma as any).softwareRelease.findUnique({ where: { id } });
    if (!existing) throw new NotFoundError("Software release not found.");
    if (existing.status === "PUBLISHED") {
      throw new ConflictError(`Release v${existing.versionNumber} is already published.`);
    }
    if (existing.status === "ARCHIVED") {
      throw new ConflictError(`Archived release v${existing.versionNumber} cannot be republished.`);
    }

    const now = new Date();
    const published = await (prisma as any).softwareRelease.update({
      where: { id: existing.id },
      data: {
        status: "PUBLISHED",
        publishedById: actor.id,
        publishedByName: actor.name || actor.email || "Super Admin",
        publishedAt: now,
      },
    });

    // Notify active company users without duplicates
    if ((prisma as any).appNotification?.findFirst && (prisma as any).user?.findMany) {
      try {
        const users = await (prisma as any).user.findMany({
          where: { companyId, isActive: true },
          select: { id: true },
        });
        for (const u of users) {
          const already = await (prisma as any).appNotification.findFirst({
            where: {
              companyId,
              userId: u.id,
              eventType: "SOFTWARE_RELEASE_PUBLISHED",
              referenceId: published.id,
            },
            select: { id: true },
          });
          if (!already) {
            await (prisma as any).appNotification.create({
              data: {
                companyId,
                userId: u.id,
                eventType: "SOFTWARE_RELEASE_PUBLISHED",
                title: `Release Notes Published: ALFAPOS v${published.versionNumber}`,
                message: `${published.title} — Open What's New to view published release notes.`,
                referenceType: "SOFTWARE_RELEASE",
                referenceId: published.id,
                actionUrl: "/version-control/whats-new",
                metadata: JSON.stringify({ versionNumber: published.versionNumber }),
              },
            });
          }
        }
      } catch {
        // Non-fatal notification delivery
      }
    }

    if ((prisma as any).auditLog?.create) {
      await (prisma as any).auditLog
        .create({
          data: {
            userId: actor.id,
            action: "RELEASE_PUBLISHED",
            entityType: "SOFTWARE_RELEASE",
            entityId: published.id,
            newValues: JSON.stringify({
              versionNumber: published.versionNumber,
              title: published.title,
              publishedAt: now.toISOString(),
            }),
          },
        })
        .catch(() => {});
    }

    return serializeRelease(published);
  }

  async archiveRelease(id: string, actor: { id: string }) {
    const existing = await (prisma as any).softwareRelease.findUnique({ where: { id } });
    if (!existing) throw new NotFoundError("Software release not found.");
    if (existing.status !== "PUBLISHED") {
      throw new ConflictError("Only PUBLISHED release notes can be archived.");
    }
    const archived = await (prisma as any).softwareRelease.update({
      where: { id: existing.id },
      data: { status: "ARCHIVED", archivedAt: new Date() },
    });

    if ((prisma as any).auditLog?.create) {
      await (prisma as any).auditLog
        .create({
          data: {
            userId: actor.id,
            action: "RELEASE_ARCHIVED",
            entityType: "SOFTWARE_RELEASE",
            entityId: archived.id,
            newValues: JSON.stringify({ versionNumber: archived.versionNumber, status: "ARCHIVED" }),
          },
        })
        .catch(() => {});
    }
    return serializeRelease(archived);
  }

  async deleteDraftRelease(id: string, actor: { id: string }) {
    const existing = await (prisma as any).softwareRelease.findUnique({ where: { id } });
    if (!existing) throw new NotFoundError("Software release not found.");
    if (existing.status !== "DRAFT") {
      throw new ConflictError(
        `Cannot permanently delete ${existing.status} release v${existing.versionNumber}. Archive published releases instead.`
      );
    }
    await (prisma as any).softwareRelease.delete({ where: { id: existing.id } });

    if ((prisma as any).auditLog?.create) {
      await (prisma as any).auditLog
        .create({
          data: {
            userId: actor.id,
            action: "RELEASE_DRAFT_DELETED",
            entityType: "SOFTWARE_RELEASE",
            entityId: existing.id,
            oldValues: JSON.stringify({ versionNumber: existing.versionNumber, title: existing.title }),
          },
        })
        .catch(() => {});
    }
    return { deleted: true, versionNumber: existing.versionNumber };
  }
}

export const versionControlService = new VersionControlService();
