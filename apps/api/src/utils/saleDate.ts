import { prisma } from "@dreamspos/database";
import { UserRole, hasPermission } from "@dreamspos/shared";
import { BadRequestError, ConflictError, ForbiddenError } from "./errors";

export const KARACHI_TIMEZONE = "Asia/Karachi";
export const BACKDATE_SALE_PERMISSION = "sales.backdate";

/**
 * Returns today's calendar date in Asia/Karachi timezone as YYYY-MM-DD.
 */
export function getKarachiTodayIsoDate(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: KARACHI_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const year = parts.find((p) => p.type === "year")?.value || "";
  const month = parts.find((p) => p.type === "month")?.value || "";
  const day = parts.find((p) => p.type === "day")?.value || "";
  return `${year}-${month}-${day}`;
}

/**
 * Formats a YYYY-MM-DD date string as DD/MM/YYYY for user-facing messages.
 */
export function formatIsoDateAsDDMMYYYY(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || "").trim());
  if (!match) return String(isoDate || "");
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/**
 * Parses a YYYY-MM-DD, DD/MM/YYYY, or ISO datetime string into a validated YYYY-MM-DD calendar date.
 * Rejects malformed or impossible calendar dates (e.g. 31/02/2026).
 */
export function parseSaleDateInputToIso(rawInput: string): string {
  const trimmed = String(rawInput || "").trim();
  if (!trimmed) {
    throw new BadRequestError("Sale Date is required.");
  }

  let year: number;
  let month: number;
  let day: number;

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(trimmed);
  const dmyMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);

  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else if (dmyMatch) {
    day = Number(dmyMatch[1]);
    month = Number(dmyMatch[2]);
    year = Number(dmyMatch[3]);
  } else {
    throw new BadRequestError("Invalid Sale Date format. Expected DD/MM/YYYY or YYYY-MM-DD.");
  }

  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    throw new BadRequestError("Invalid Sale Date. Please select a valid calendar date.");
  }

  // Validate real calendar date (handles leap years and month lengths)
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new BadRequestError("Invalid Sale Date. Please select a valid calendar date.");
  }

  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${year}-${mm}-${dd}`;
}

/**
 * Checks whether a user is authorized to create backdated sales.
 * - SUPER_ADMIN, ADMIN, and STORE_MANAGER are authorized by role policy.
 * - CASHIER (and other roles) are denied by default unless explicitly granted
 *   the `sales.backdate` permission in the Roles & Permissions database table.
 */
export async function canUserBackdateSales(
  role: UserRole | string | undefined,
  userId?: string
): Promise<boolean> {
  const normalizedRole = String(role || "").trim().toUpperCase() as UserRole;
  if (hasPermission(normalizedRole, BACKDATE_SALE_PERMISSION)) {
    return true;
  }

  if (!userId) return false;

  try {
    const userWithPerm = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        role: {
          select: {
            permissions: {
              where: {
                permission: { slug: BACKDATE_SALE_PERMISSION },
              },
              select: { permissionId: true },
            },
          },
        },
      },
    });
    return Boolean(userWithPerm?.role?.permissions && userWithPerm.role.permissions.length > 0);
  } catch {
    return false;
  }
}

/**
 * Reads an optional accounting period lock date from company settings (`accountingLockDate` or `closedPeriodEndDate`).
 * Returns YYYY-MM-DD if configured, or null if no accounting period lock is active.
 */
export async function getAccountingLockDateIso(companyId: string): Promise<string | null> {
  try {
    const settings = await prisma.setting.findMany({
      where: {
        companyId,
        key: { in: ["accountingLockDate", "closedPeriodEndDate", "finance.accountingLockDate"] },
      },
      select: { value: true },
    });
    for (const s of settings) {
      const raw = String(s.value || "").trim();
      if (!raw) continue;
      try {
        return parseSaleDateInputToIso(raw);
      } catch {
        // Ignore non-date values
      }
    }
    return null;
  } catch {
    return null;
  }
}

export interface ResolvedSaleDate {
  saleDate: Date;
  saleDateStr: string;
  isBackdated: boolean;
}

/**
 * Authoritatively parses, validates, and resolves the business Sale Date in Asia/Karachi timezone.
 *
 * Rules enforced:
 * 1. Defaults to today (Asia/Karachi) if omitted.
 * 2. Rejects future dates (HTTP 400).
 * 3. Rejects previous dates for unauthorized roles/users (HTTP 403).
 * 4. Rejects previous dates on or before a locked accounting period (HTTP 409).
 * 5. Rejects backdating into live POS cash register checkout channel (HTTP 400).
 * 6. For today's date, preserves the exact current timestamp; for valid backdated sales,
 *    anchors at 12:00:00+05:00 so calendar-date reporting in Asia/Karachi & UTC never drifts.
 */
export async function resolveAndValidateSaleDate(
  rawSaleDate: string | null | undefined,
  options: {
    companyId: string;
    role: UserRole | string | undefined;
    userId?: string;
    channel?: string;
    now?: Date;
  }
): Promise<ResolvedSaleDate> {
  const now = options.now || new Date();
  const todayStr = getKarachiTodayIsoDate(now);

  if (rawSaleDate === undefined || rawSaleDate === null || String(rawSaleDate).trim() === "") {
    return {
      saleDate: now,
      saleDateStr: todayStr,
      isBackdated: false,
    };
  }

  const saleDateStr = parseSaleDateInputToIso(String(rawSaleDate));

  if (saleDateStr > todayStr) {
    throw new BadRequestError(
      `Future sale dates are not allowed. Sale Date cannot be later than today (${formatIsoDateAsDDMMYYYY(todayStr)}).`
    );
  }

  if (saleDateStr === todayStr) {
    return {
      saleDate: now,
      saleDateStr: todayStr,
      isBackdated: false,
    };
  }

  // Previous date (backdated sale)
  const canBackdate = await canUserBackdateSales(options.role, options.userId);
  if (!canBackdate) {
    throw new ForbiddenError(
      "Forbidden: You do not have permission to create backdated sales. Cashiers must use today's date unless granted the sales.backdate permission."
    );
  }

  const normalizedChannel = String(options.channel || "").trim().toUpperCase();
  if (normalizedChannel === "POS") {
    throw new BadRequestError(
      "Backdated sales cannot be posted into a live POS cash register shift. Use Manual or Online sale channel on Create Sale."
    );
  }

  const lockDateStr = await getAccountingLockDateIso(options.companyId);
  if (lockDateStr && saleDateStr <= lockDateStr) {
    throw new ConflictError(
      `Cannot record a backdated sale on ${formatIsoDateAsDDMMYYYY(saleDateStr)} because the accounting period through ${formatIsoDateAsDDMMYYYY(lockDateStr)} is locked.`
    );
  }

  // Anchor backdated business date at 12:00:00 PKT (+05:00) so it unambiguously belongs
  // to saleDateStr across Asia/Karachi and UTC date queries.
  const saleDate = new Date(`${saleDateStr}T12:00:00.000+05:00`);
  return {
    saleDate,
    saleDateStr,
    isBackdated: true,
  };
}
