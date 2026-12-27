export const KARACHI_TIMEZONE = "Asia/Karachi";

/**
 * Returns today's calendar date in Asia/Karachi timezone as YYYY-MM-DD.
 */
export function getKarachiTodayIsoDate(now = new Date()) {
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
 * Formats a YYYY-MM-DD string as DD/MM/YYYY.
 */
export function formatIsoToDDMMYYYY(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || "").trim());
  if (!match) return String(isoDate || "");
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/**
 * Validates a selected Sale Date (YYYY-MM-DD) against Asia/Karachi today and RBAC permissions.
 * Returns { valid: true } or { valid: false, message: string }.
 */
export function validateSaleDateSelection(saleDateIso, { allowBackdate = false, now = new Date() } = {}) {
  const trimmed = String(saleDateIso || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return { valid: false, message: "Please select a valid Sale Date (DD/MM/YYYY)." };
  }

  const todayIso = getKarachiTodayIsoDate(now);
  if (trimmed > todayIso) {
    return {
      valid: false,
      message: `Future sale dates are not allowed. Sale Date cannot be later than today (${formatIsoToDDMMYYYY(todayIso)}).`,
    };
  }

  if (trimmed < todayIso && !allowBackdate) {
    return {
      valid: false,
      message: "You do not have permission to select a previous sale date. Only authorized users can create backdated sales.",
    };
  }

  return { valid: true };
}
