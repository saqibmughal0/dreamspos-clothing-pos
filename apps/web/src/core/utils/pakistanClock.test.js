import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { formatPakistanTime12h, formatPakistanPosDate } from "./pakistanClock";

describe("Pakistan Standard Time (Asia/Karachi) POS Clock", () => {
  it("formats 12-hour hh:mm:ss AM/PM accurately in Asia/Karachi including midnight and noon transitions", () => {
    // 2026-12-16T19:00:00Z -> 2026-12-17 12:00:00 AM PKT (midnight rollover)
    expect(formatPakistanTime12h("2026-12-16T19:00:00.000Z")).toBe("12:00:00 AM");
    expect(formatPakistanPosDate("2026-12-16T19:00:00.000Z")).toBe("Thu, Dec 17, 2026");

    // 2026-12-16T18:59:59Z -> 2026-12-16 11:59:59 PM PKT (1 second before midnight)
    expect(formatPakistanTime12h("2026-12-16T18:59:59.000Z")).toBe("11:59:59 PM");
    expect(formatPakistanPosDate("2026-12-16T18:59:59.000Z")).toBe("Wed, Dec 16, 2026");

    // 2026-12-17T07:00:00Z -> 2026-12-17 12:00:00 PM PKT (noon)
    expect(formatPakistanTime12h("2026-12-17T07:00:00.000Z")).toBe("12:00:00 PM");

    // 2026-12-17T09:05:09Z -> 2026-12-17 02:05:09 PM PKT
    expect(formatPakistanTime12h("2026-12-17T09:05:09.000Z")).toBe("02:05:09 PM");
  });

  it("removes hardcoded 09:25:32 from posHeader.jsx and cleans up interval + visibility listener on unmount", () => {
    const headerSource = fs.readFileSync(
      path.resolve(__dirname, "../../feature-module/pos/posHeader.jsx"),
      "utf-8"
    );
    expect(headerSource).not.toContain("09:25:32");
    expect(headerSource).toContain("formatPakistanTime12h");
    expect(headerSource).toContain("window.setInterval(updateClock, 1000)");
    expect(headerSource).toContain("window.clearInterval(timerId)");
    expect(headerSource).toContain("visibilitychange");
    expect(headerSource).toContain("bg-teal text-white");
  });

  it("uses Asia/Karachi live date below Point of Sale heading in pos.jsx", () => {
    const posSource = fs.readFileSync(
      path.resolve(__dirname, "../../feature-module/pos/pos.jsx"),
      "utf-8"
    );
    expect(posSource).toContain("formatPakistanPosDate");
  });
});
