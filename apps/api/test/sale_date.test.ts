import { describe, it, expect, vi, beforeEach } from "vitest";
import { UserRole } from "@dreamspos/shared";
import { prisma } from "@dreamspos/database";
import {
  getKarachiTodayIsoDate,
  formatIsoDateAsDDMMYYYY,
  parseSaleDateInputToIso,
  resolveAndValidateSaleDate,
} from "../src/utils/saleDate";

describe("Sale Date validation, timezone handling & RBAC", () => {
  // Fixed reference instant: 2026-12-27 22:00:00 PKT (+05:00) = 2026-12-27T17:00:00Z
  const FIXED_NOW = new Date("2026-12-27T17:00:00.000Z");

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(prisma.setting, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.user, "findUnique").mockResolvedValue(null as any);
  });

  it("resolves today's date in Asia/Karachi timezone and formats as DD/MM/YYYY", () => {
    expect(getKarachiTodayIsoDate(FIXED_NOW)).toBe("2026-12-27");
    expect(formatIsoDateAsDDMMYYYY("2026-12-27")).toBe("27/12/2026");

    // 2026-12-27T20:00:00Z is already 2026-12-28 01:00:00 in Asia/Karachi
    const lateUtc = new Date("2026-12-27T20:00:00.000Z");
    expect(getKarachiTodayIsoDate(lateUtc)).toBe("2026-12-28");
  });

  it("parses valid YYYY-MM-DD and DD/MM/YYYY inputs and rejects impossible calendar dates", () => {
    expect(parseSaleDateInputToIso("2026-12-15")).toBe("2026-12-15");
    expect(parseSaleDateInputToIso("15/12/2026")).toBe("2026-12-15");
    expect(() => parseSaleDateInputToIso("31/02/2026")).toThrow(/Invalid Sale Date/i);
    expect(() => parseSaleDateInputToIso("2026-13-01")).toThrow(/Invalid Sale Date/i);
  });

  it("defaults to today (Asia/Karachi) when saleDate is omitted and accepts today for Cashier", async () => {
    const res = await resolveAndValidateSaleDate(undefined, {
      companyId: "comp-1",
      role: UserRole.CASHIER,
      userId: "cashier-1",
      channel: "MANUAL",
      now: FIXED_NOW,
    });
    expect(res.saleDateStr).toBe("2026-12-27");
    expect(res.isBackdated).toBe(false);
    expect(res.saleDate.getTime()).toBe(FIXED_NOW.getTime());

    const explicitToday = await resolveAndValidateSaleDate("2026-12-27", {
      companyId: "comp-1",
      role: UserRole.CASHIER,
      userId: "cashier-1",
      channel: "MANUAL",
      now: FIXED_NOW,
    });
    expect(explicitToday.saleDateStr).toBe("2026-12-27");
    expect(explicitToday.isBackdated).toBe(false);
  });

  it("allows Super Admin and Admin to select a valid previous sale date", async () => {
    const res = await resolveAndValidateSaleDate("2026-12-20", {
      companyId: "comp-1",
      role: UserRole.SUPER_ADMIN,
      userId: "sa-1",
      channel: "MANUAL",
      now: FIXED_NOW,
    });
    expect(res.saleDateStr).toBe("2026-12-20");
    expect(res.isBackdated).toBe(true);
    expect(res.saleDate.toISOString()).toBe("2026-12-20T07:00:00.000Z"); // 12:00:00 PKT
  });

  it("rejects future sale dates for all roles including Super Admin (HTTP 400)", async () => {
    await expect(
      resolveAndValidateSaleDate("2026-12-28", {
        companyId: "comp-1",
        role: UserRole.SUPER_ADMIN,
        userId: "sa-1",
        channel: "MANUAL",
        now: FIXED_NOW,
      })
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejects unauthorized Cashier backdating by default (HTTP 403)", async () => {
    await expect(
      resolveAndValidateSaleDate("2026-12-20", {
        companyId: "comp-1",
        role: UserRole.CASHIER,
        userId: "cashier-1",
        channel: "MANUAL",
        now: FIXED_NOW,
      })
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("allows Cashier to backdate when explicitly granted sales.backdate in Roles & Permissions", async () => {
    vi.spyOn(prisma.user, "findUnique").mockResolvedValue({
      role: { permissions: [{ permissionId: "perm-backdate-1" }] },
    } as any);

    const res = await resolveAndValidateSaleDate("2026-12-22", {
      companyId: "comp-1",
      role: UserRole.CASHIER,
      userId: "cashier-authorized",
      channel: "MANUAL",
      now: FIXED_NOW,
    });
    expect(res.saleDateStr).toBe("2026-12-22");
    expect(res.isBackdated).toBe(true);
  });

  it("rejects backdated sales on or before a locked accounting period (HTTP 409)", async () => {
    vi.spyOn(prisma.setting, "findMany").mockResolvedValue([
      { value: "2026-12-25" },
    ] as any);

    await expect(
      resolveAndValidateSaleDate("2026-12-25", {
        companyId: "comp-1",
        role: UserRole.SUPER_ADMIN,
        userId: "sa-1",
        channel: "MANUAL",
        now: FIXED_NOW,
      })
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("rejects backdated sales on the live POS cash register channel (HTTP 400)", async () => {
    await expect(
      resolveAndValidateSaleDate("2026-12-20", {
        companyId: "comp-1",
        role: UserRole.SUPER_ADMIN,
        userId: "sa-1",
        channel: "POS",
        now: FIXED_NOW,
      })
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});
