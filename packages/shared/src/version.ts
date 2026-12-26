/**
 * Single authoritative application version metadata for ALFAPOS.
 * Publishing release notes in the database NEVER mutates this installed version.
 * Update only through the authorized build & deployment process.
 */
export const APP_VERSION_INFO = {
  softwareName: "ALFAPOS",
  version: "1.0.0",
  releaseChannel: "Stable",
  releaseType: "Major Release",
  releaseDate: "2026-12-26",
  developerBranding: "Developed & Powered By Blank Slate Technology Pvt. Ltd.",
} as const;

export const SEMVER_REGEX = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function isValidSemver(version: string): boolean {
  return SEMVER_REGEX.test(String(version || "").trim());
}

/**
 * Compares two Semantic Version strings in ascending order (-1, 0, 1).
 * Negate for descending order.
 */
export function compareSemver(a: string, b: string): number {
  const ma = String(a || "").trim().match(SEMVER_REGEX);
  const mb = String(b || "").trim().match(SEMVER_REGEX);
  if (!ma && !mb) return String(a || "").localeCompare(String(b || ""));
  if (!ma) return -1;
  if (!mb) return 1;
  for (let i = 1; i <= 3; i++) {
    const na = parseInt(ma[i], 10);
    const nb = parseInt(mb[i], 10);
    if (na !== nb) return na - nb;
  }
  return 0;
}
