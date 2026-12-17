const PKT_TIMEZONE = "Asia/Karachi";

/**
 * Formats a Date (or timestamp) strictly in Pakistan Standard Time (Asia/Karachi, UTC+05:00)
 * using 12-hour format: hh:mm:ss AM/PM.
 */
export function formatPakistanTime12h(value = new Date()) {
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return "—";

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: PKT_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }).formatToParts(dt);

  const get = (type) => parts.find((p) => p.type === type)?.value || "";
  const hour = get("hour").padStart(2, "0");
  const minute = get("minute").padStart(2, "0");
  const second = get("second").padStart(2, "0");
  const dayPeriod = get("dayPeriod").toUpperCase();

  return `${hour}:${minute}:${second} ${dayPeriod}`.trim();
}

/**
 * Formats the POS header subtitle date strictly in Pakistan Standard Time (Asia/Karachi),
 * e.g. "Thu, Dec 17, 2026".
 */
export function formatPakistanPosDate(value = new Date()) {
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return "—";

  return new Intl.DateTimeFormat("en-US", {
    timeZone: PKT_TIMEZONE,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(dt);
}
