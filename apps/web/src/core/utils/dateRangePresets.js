export const KARACHI_TIMEZONE = "Asia/Karachi";

export const DATE_RANGE_PRESETS = [
  { value: "ALL", label: "All Dates" },
  { value: "TODAY", label: "Today" },
  { value: "YESTERDAY", label: "Yesterday" },
  { value: "LAST_7_DAYS", label: "Last 7 Days" },
  { value: "LAST_30_DAYS", label: "Last 30 Days" },
  { value: "THIS_WEEK", label: "This Week" },
  { value: "LAST_WEEK", label: "Last Week" },
  { value: "THIS_MONTH", label: "This Month" },
  { value: "LAST_MONTH", label: "Last Month" },
  { value: "THIS_YEAR", label: "This Year" },
  { value: "LAST_YEAR", label: "Last Year" },
  { value: "CUSTOM", label: "Custom Date Range" },
];

export function getKarachiTodayIso(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: KARACHI_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const y = parts.find((p) => p.type === "year")?.value || "2026";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  const d = parts.find((p) => p.type === "day")?.value || "01";
  return `${y}-${m}-${d}`;
}

export function formatIsoToDDMMYYYY(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || "").trim());
  if (!m) return String(isoDate || "");
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function formatDateToDDMMYYYY(rawDate) {
  if (!rawDate) return "—";
  const d = new Date(rawDate);
  if (Number.isNaN(d.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: KARACHI_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(d);
  const dd = parts.find((p) => p.type === "day")?.value || "";
  const mm = parts.find((p) => p.type === "month")?.value || "";
  const yyyy = parts.find((p) => p.type === "year")?.value || "";
  return dd && mm && yyyy ? `${dd}/${mm}/${yyyy}` : "—";
}

function parseIsoUtcParts(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return { y, m, d };
}

function toIsoFromUtcDate(dt) {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function shiftIsoDays(iso, deltaDays) {
  const { y, m, d } = parseIsoUtcParts(iso);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return toIsoFromUtcDate(dt);
}

/**
 * Resolves a date preset (or custom range) into canonical YYYY-MM-DD bounds in Asia/Karachi
 * plus a human-readable label for UI & PDF/Excel export headers.
 */
export function resolveDateRangePreset(
  preset,
  { customFrom = "", customTo = "", now = new Date() } = {}
) {
  const key = String(preset || "ALL").trim().toUpperCase();
  const today = getKarachiTodayIso(now);
  const { y, m, d } = parseIsoUtcParts(today);
  const todayUtc = new Date(Date.UTC(y, m - 1, d));
  // ISO week starts Monday (Mon=0 ... Sun=6)
  const weekdayMon0 = (todayUtc.getUTCDay() + 6) % 7;

  switch (key) {
    case "ALL":
      return { preset: "ALL", fromDate: "", toDate: "", label: "All Dates" };

    case "TODAY":
      return {
        preset: "TODAY",
        fromDate: today,
        toDate: today,
        label: `Today (${formatIsoToDDMMYYYY(today)})`,
      };

    case "YESTERDAY": {
      const yest = shiftIsoDays(today, -1);
      return {
        preset: "YESTERDAY",
        fromDate: yest,
        toDate: yest,
        label: `Yesterday (${formatIsoToDDMMYYYY(yest)})`,
      };
    }

    case "LAST_7_DAYS": {
      const from = shiftIsoDays(today, -6);
      return {
        preset: "LAST_7_DAYS",
        fromDate: from,
        toDate: today,
        label: `Last 7 Days (${formatIsoToDDMMYYYY(from)} – ${formatIsoToDDMMYYYY(today)})`,
      };
    }

    case "LAST_30_DAYS": {
      const from = shiftIsoDays(today, -29);
      return {
        preset: "LAST_30_DAYS",
        fromDate: from,
        toDate: today,
        label: `Last 30 Days (${formatIsoToDDMMYYYY(from)} – ${formatIsoToDDMMYYYY(today)})`,
      };
    }

    case "THIS_WEEK": {
      const monday = shiftIsoDays(today, -weekdayMon0);
      return {
        preset: "THIS_WEEK",
        fromDate: monday,
        toDate: today,
        label: `This Week (${formatIsoToDDMMYYYY(monday)} – ${formatIsoToDDMMYYYY(today)})`,
      };
    }

    case "LAST_WEEK": {
      const lastMonday = shiftIsoDays(today, -weekdayMon0 - 7);
      const lastSunday = shiftIsoDays(lastMonday, 6);
      return {
        preset: "LAST_WEEK",
        fromDate: lastMonday,
        toDate: lastSunday,
        label: `Last Week (${formatIsoToDDMMYYYY(lastMonday)} – ${formatIsoToDDMMYYYY(lastSunday)})`,
      };
    }

    case "THIS_MONTH": {
      const firstOfMonth = `${y}-${String(m).padStart(2, "0")}-01`;
      return {
        preset: "THIS_MONTH",
        fromDate: firstOfMonth,
        toDate: today,
        label: `This Month (${formatIsoToDDMMYYYY(firstOfMonth)} – ${formatIsoToDDMMYYYY(today)})`,
      };
    }

    case "LAST_MONTH": {
      const prevMonthEndUtc = new Date(Date.UTC(y, m - 1, 0));
      const prevYear = prevMonthEndUtc.getUTCFullYear();
      const prevMonth = prevMonthEndUtc.getUTCMonth() + 1;
      const firstOfPrev = `${prevYear}-${String(prevMonth).padStart(2, "0")}-01`;
      const lastOfPrev = toIsoFromUtcDate(prevMonthEndUtc);
      return {
        preset: "LAST_MONTH",
        fromDate: firstOfPrev,
        toDate: lastOfPrev,
        label: `Last Month (${formatIsoToDDMMYYYY(firstOfPrev)} – ${formatIsoToDDMMYYYY(lastOfPrev)})`,
      };
    }

    case "THIS_YEAR": {
      const jan1 = `${y}-01-01`;
      return {
        preset: "THIS_YEAR",
        fromDate: jan1,
        toDate: today,
        label: `This Year (${formatIsoToDDMMYYYY(jan1)} – ${formatIsoToDDMMYYYY(today)})`,
      };
    }

    case "LAST_YEAR": {
      const prevY = y - 1;
      const jan1 = `${prevY}-01-01`;
      const dec31 = `${prevY}-12-31`;
      return {
        preset: "LAST_YEAR",
        fromDate: jan1,
        toDate: dec31,
        label: `Last Year (${formatIsoToDDMMYYYY(jan1)} – ${formatIsoToDDMMYYYY(dec31)})`,
      };
    }

    case "CUSTOM": {
      const from = String(customFrom || "").trim();
      const to = String(customTo || "").trim();
      if (from && to) {
        return {
          preset: "CUSTOM",
          fromDate: from,
          toDate: to,
          label: `${formatIsoToDDMMYYYY(from)} – ${formatIsoToDDMMYYYY(to)}`,
        };
      }
      if (from) {
        return {
          preset: "CUSTOM",
          fromDate: from,
          toDate: "",
          label: `From ${formatIsoToDDMMYYYY(from)}`,
        };
      }
      if (to) {
        return {
          preset: "CUSTOM",
          fromDate: "",
          toDate: to,
          label: `Up to ${formatIsoToDDMMYYYY(to)}`,
        };
      }
      return { preset: "CUSTOM", fromDate: "", toDate: "", label: "Custom Date Range" };
    }

    default:
      return { preset: "ALL", fromDate: "", toDate: "", label: "All Dates" };
  }
}

export function validateCustomDateRange(fromDate, toDate) {
  const from = String(fromDate || "").trim();
  const to = String(toDate || "").trim();
  if (!from && !to) {
    return { valid: false, message: "Please select a From Date and/or To Date." };
  }
  if (from && to && from > to) {
    return { valid: false, message: "From Date cannot be later than To Date." };
  }
  return { valid: true };
}
