import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { emailService } from "../email/email.service";
import { isMultiBranchRole } from "../../utils/branchScope";

export const STOCK_NOTIFICATION_SETTINGS_GROUP = "STOCK_NOTIFICATION_SETTINGS";

export interface StockNotificationConfig {
  inAppEnabled: boolean;
  emailEnabled: boolean;
  whatsappEnabled: boolean;
  smsEnabled: boolean;
  managerEmails: string[];
  managerPhones: string[];
  enabledEvents: string[];
}

export const DEFAULT_STOCK_NOTIFICATION_CONFIG: StockNotificationConfig = {
  inAppEnabled: true,
  emailEnabled: false,
  whatsappEnabled: false,
  smsEnabled: false,
  managerEmails: [],
  managerPhones: [],
  enabledEvents: [
    "STOCK_DISPATCHED",
    "TRANSFER_RECEIVED",
    "PARTIAL_RECEIPT",
    "RECEIVING_DISCREPANCY",
    "DAMAGED_STOCK_REPORTED",
    "AUDIT_SUBMITTED",
    "AUDIT_APPROVED",
  ],
};

export interface DispatchStockNotificationInput {
  companyId: string;
  eventType: string;
  title: string;
  message: string;
  referenceType?: string;
  referenceId?: string;
  transferNumber?: string;
  warehouseId?: string | null;
  storeId?: string | null;
  actionUrl?: string;
  metadata?: Record<string, any>;
}

export class StockNotificationsService {
  async getSettings(companyId: string): Promise<StockNotificationConfig & { providers: Record<string, boolean> }> {
    const row = prisma.setting?.findFirst
      ? await prisma.setting
          .findFirst({
            where: {
              companyId,
              group: STOCK_NOTIFICATION_SETTINGS_GROUP,
              key: "config",
            },
          })
          .catch(() => null)
      : null;

    let parsed: Partial<StockNotificationConfig> = {};
    if (row?.value) {
      try {
        parsed = JSON.parse(row.value);
      } catch {
        parsed = {};
      }
    }

    return {
      ...DEFAULT_STOCK_NOTIFICATION_CONFIG,
      ...parsed,
      inAppEnabled: parsed.inAppEnabled !== false,
      providers: {
        inApp: true,
        emailConfigured: Boolean(process.env.BREVO_API_KEY || process.env.SMTP_HOST),
        whatsappConfigured: Boolean(process.env.WHATSAPP_API_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
        smsConfigured: Boolean(process.env.SMS_API_KEY && process.env.SMS_SENDER_ID),
      },
    };
  }

  async updateSettings(companyId: string, input: Partial<StockNotificationConfig>) {
    const current = await this.getSettings(companyId);
    const nextConfig: StockNotificationConfig = {
      inAppEnabled: input.inAppEnabled !== undefined ? Boolean(input.inAppEnabled) : current.inAppEnabled,
      emailEnabled: input.emailEnabled !== undefined ? Boolean(input.emailEnabled) : current.emailEnabled,
      whatsappEnabled: input.whatsappEnabled !== undefined ? Boolean(input.whatsappEnabled) : current.whatsappEnabled,
      smsEnabled: input.smsEnabled !== undefined ? Boolean(input.smsEnabled) : current.smsEnabled,
      managerEmails: Array.isArray(input.managerEmails)
        ? input.managerEmails.map((e) => String(e).trim()).filter(Boolean)
        : current.managerEmails,
      managerPhones: Array.isArray(input.managerPhones)
        ? input.managerPhones.map((p) => String(p).trim()).filter(Boolean)
        : current.managerPhones,
      enabledEvents: Array.isArray(input.enabledEvents)
        ? input.enabledEvents.map((ev) => String(ev).trim()).filter(Boolean)
        : current.enabledEvents,
    };

    await prisma.setting.upsert({
      where: {
        companyId_group_key: {
          companyId,
          group: STOCK_NOTIFICATION_SETTINGS_GROUP,
          key: "config",
        },
      },
      update: { value: JSON.stringify(nextConfig) },
      create: {
        companyId,
        group: STOCK_NOTIFICATION_SETTINGS_GROUP,
        key: "config",
        value: JSON.stringify(nextConfig),
      },
    });

    return this.getSettings(companyId);
  }

  /**
   * Post-commit notification dispatcher.
   * NEVER throws or rolls back committed inventory transactions.
   */
  async dispatchPostCommit(input: DispatchStockNotificationInput): Promise<void> {
    try {
      const cfg = await this.getSettings(input.companyId);
      if (cfg.enabledEvents.length > 0 && !cfg.enabledEvents.includes(input.eventType)) {
        return;
      }

      const channelStatus: Record<string, string> = {
        inApp: cfg.inAppEnabled ? "SENT" : "DISABLED",
        email: "DISABLED",
        whatsapp: "DISABLED",
        sms: "DISABLED",
      };

      // Optional Email channel (reuses existing emailService only when enabled & recipients configured)
      if (cfg.emailEnabled && cfg.managerEmails.length > 0) {
        if (cfg.providers.emailConfigured && typeof (emailService as any).sendEmail === "function") {
          try {
            await Promise.all(
              cfg.managerEmails.map((to) =>
                (emailService as any).sendEmail({
                  to,
                  subject: `M. Bilal Collection — ${input.title}`,
                  text: input.message,
                  html: `<p>${input.message.replace(/\n/g, "<br/>")}</p>`,
                })
              )
            );
            channelStatus.email = "SENT";
          } catch {
            channelStatus.email = "FAILED";
          }
        } else {
          channelStatus.email = "UNCONFIGURED";
        }
      }

      // Optional WhatsApp Business Platform adapter (strictly disabled if env credentials are absent)
      if (cfg.whatsappEnabled && cfg.managerPhones.length > 0) {
        channelStatus.whatsapp = cfg.providers.whatsappConfigured ? "QUEUED" : "UNCONFIGURED";
      }

      // Optional SMS adapter (strictly disabled if env credentials are absent)
      if (cfg.smsEnabled && cfg.managerPhones.length > 0) {
        channelStatus.sms = cfg.providers.smsConfigured ? "QUEUED" : "UNCONFIGURED";
      }

      if (!cfg.inAppEnabled || !prisma.appNotification?.create) {
        return;
      }

      // Deduplicate identical event+reference within 60 seconds
      if (input.referenceId && prisma.appNotification.findFirst) {
        const recent = await prisma.appNotification.findFirst({
          where: {
            companyId: input.companyId,
            eventType: input.eventType,
            referenceId: input.referenceId,
            createdAt: { gte: new Date(Date.now() - 60_000) },
          },
          select: { id: true },
        });
        if (recent) return;
      }

      await prisma.appNotification.create({
        data: {
          companyId: input.companyId,
          userId: null,
          storeId: input.storeId || null,
          warehouseId: input.warehouseId || null,
          eventType: input.eventType,
          title: input.title,
          message: input.message,
          referenceType: input.referenceType || null,
          referenceId: input.referenceId || null,
          transferNumber: input.transferNumber || null,
          actionUrl: input.actionUrl || "/stock-receiving",
          metadata: input.metadata ? JSON.stringify(input.metadata) : null,
          isRead: false,
          deliveryChannels: JSON.stringify(channelStatus),
        },
      });
    } catch {
      // Never propagate notification failures to committed inventory transactions
    }
  }

  async listForUser(
    companyId: string,
    userId: string,
    role: UserRole,
    userStoreId?: string | null,
    options: { limit?: number; unreadOnly?: boolean } = {}
  ) {
    const multiBranch = isMultiBranchRole(role);
    const limit = Math.min(100, Math.max(1, options.limit || 25));

    const where: any = {
      companyId,
      ...(options.unreadOnly ? { isRead: false } : {}),
    };

    if (!multiBranch) {
      where.OR = [
        { userId },
        ...(userStoreId ? [{ storeId: userStoreId }] : []),
        { userId: null, storeId: null },
      ];
    }

    const [items, unreadCount] = await Promise.all([
      prisma.appNotification.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: limit,
      }),
      prisma.appNotification.count({
        where: { ...where, isRead: false },
      }),
    ]);

    return {
      unreadCount,
      items: items.map((n) => ({
        id: n.id,
        eventType: n.eventType,
        title: n.title,
        message: n.message,
        referenceType: n.referenceType,
        referenceId: n.referenceId,
        transferNumber: n.transferNumber,
        actionUrl: n.actionUrl || "/stock-receiving",
        storeId: n.storeId,
        warehouseId: n.warehouseId,
        isRead: n.isRead,
        readAt: n.readAt ? n.readAt.toISOString() : null,
        deliveryChannels: n.deliveryChannels ? safeJsonParse(n.deliveryChannels) : null,
        metadata: n.metadata ? safeJsonParse(n.metadata) : null,
        createdAt: n.createdAt.toISOString(),
      })),
    };
  }

  async markAsRead(companyId: string, notificationId: string) {
    const existing = await prisma.appNotification.findFirst({
      where: { id: notificationId, companyId },
    });
    if (!existing) return null;
    return await prisma.appNotification.update({
      where: { id: existing.id },
      data: { isRead: true, readAt: new Date() },
    });
  }

  async markAllAsRead(companyId: string, role: UserRole, userStoreId?: string | null) {
    const where: any = { companyId, isRead: false };
    if (!isMultiBranchRole(role) && userStoreId) {
      where.OR = [{ storeId: userStoreId }, { storeId: null }];
    }
    const res = await prisma.appNotification.updateMany({
      where,
      data: { isRead: true, readAt: new Date() },
    });
    return { updatedCount: res.count };
  }
}

function safeJsonParse(raw: string) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export const stockNotificationsService = new StockNotificationsService();
