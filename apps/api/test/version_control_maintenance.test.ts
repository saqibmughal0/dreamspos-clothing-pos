import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { APP_VERSION_INFO, compareSemver, isValidSemver, UserRole } from "@dreamspos/shared";
import { prisma, PRESERVED_SYSTEM_TABLES } from "@dreamspos/database";
import { config } from "../src/config";
import { errorHandler } from "../src/middleware/errorHandler";
import { versionControlRouter } from "../src/modules/version-control/versionControl.routes";
import {
  FACTORY_RESET_CONFIRM_PHRASE,
  PROTECTED_SETTINGS_INFO,
  RESETTABLE_SETTINGS_CATEGORIES,
  SETTINGS_RESET_CONFIRM_PHRASE,
} from "../src/modules/version-control/maintenance.service";

function runRouter(
  method: string,
  path: string,
  opts: { role: UserRole; userId?: string; body?: any }
) {
  const token = jwt.sign(
    {
      id: opts.userId || "user-1",
      companyId: "comp-1",
      role: opts.role,
      email: opts.role === UserRole.SUPER_ADMIN ? "hmsaqibmughal@gmail.com" : "staff@test.local",
    },
    config.jwt.secret
  );
  return new Promise<{ status: number; body: any }>((resolve) => {
    const req: any = {
      method: method.toUpperCase(),
      url: path,
      originalUrl: path,
      path,
      headers: { authorization: `Bearer ${token}` },
      body: opts.body || {},
      query: {},
      params: {},
    };
    const res: any = new EventEmitter();
    res.statusCode = 200;
    res.status = (code: number) => {
      res.statusCode = code;
      return res;
    };
    res.json = (data: any) => {
      resolve({ status: res.statusCode, body: data });
      return res;
    };
    versionControlRouter.handle(req, res, (err: any) => {
      if (err) {
        errorHandler(err, req, res, () => {
          resolve({ status: err.statusCode || 500, body: { success: false, message: err.message } });
        });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

describe("ALFAPOS Version Control, Backup & Restore, Settings Reset & Factory Reset", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Exposes authoritative Semantic Version (ALFAPOS v1.0.0) and classifies all 3 maintenance tables as A_PRESERVE", () => {
    expect(APP_VERSION_INFO.softwareName).toBe("ALFAPOS");
    expect(APP_VERSION_INFO.version).toBe("1.0.0");
    expect(isValidSemver("1.0.0")).toBe(true);
    expect(isValidSemver("1.2.3")).toBe(true);
    expect(isValidSemver("v1.0")).toBe(false);
    expect(compareSemver("1.10.0", "1.2.0")).toBeGreaterThan(0);

    const preservedNames = PRESERVED_SYSTEM_TABLES.map((t) => t.table);
    expect(preservedNames).toContain("software_releases");
    expect(preservedNames).toContain("system_backups");
    expect(preservedNames).toContain("system_maintenance_operations");
  });

  it("2. Enforces strict Super Admin-only RBAC on Manage Releases, Backups, Settings Reset, and Factory Reset", async () => {
    const restrictedRoutes: Array<[string, string]> = [
      ["POST", "/releases"],
      ["GET", "/backups"],
      ["POST", "/backups"],
      ["GET", "/settings-reset/preview"],
      ["POST", "/settings-reset/prepare"],
      ["POST", "/settings-reset/execute"],
      ["GET", "/factory-reset/preview"],
      ["POST", "/factory-reset/prepare"],
      ["POST", "/factory-reset/execute"],
    ];

    for (const role of [UserRole.CASHIER, UserRole.ACCOUNTANT, UserRole.INVENTORY, UserRole.SUPERVISOR, UserRole.ADMIN]) {
      for (const [method, url] of restrictedRoutes) {
        const res = await runRouter(method, url, { role });
        expect(res.status).toBe(403);
      }
    }
  });

  it("3. Prevents duplicate versions, validates SemVer, and prevents deleting or editing published releases", async () => {
    const badVer = await runRouter("POST", "/releases", {
      role: UserRole.SUPER_ADMIN,
      body: { versionNumber: "bad-ver", title: "Invalid" },
    });
    expect(badVer.status).toBe(400);

    vi.spyOn((prisma as any).softwareRelease, "findUnique").mockResolvedValueOnce({
      id: "r1",
      versionNumber: "1.0.0",
      status: "PUBLISHED",
    });
    const dupRes = await runRouter("POST", "/releases", {
      role: UserRole.SUPER_ADMIN,
      body: { versionNumber: "1.0.0", title: "Duplicate Release" },
    });
    expect(dupRes.status).toBe(409);

    vi.spyOn((prisma as any).softwareRelease, "findUnique").mockResolvedValueOnce({
      id: "r1",
      versionNumber: "1.0.0",
      status: "PUBLISHED",
    });
    const delPub = await runRouter("DELETE", "/releases/r1", { role: UserRole.SUPER_ADMIN });
    expect(delPub.status).toBe(409);

    vi.spyOn((prisma as any).softwareRelease, "findUnique").mockResolvedValueOnce({
      id: "r1",
      versionNumber: "1.0.0",
      status: "PUBLISHED",
    });
    const editPub = await runRouter("PUT", "/releases/r1", {
      role: UserRole.SUPER_ADMIN,
      body: { title: "Tamper Published" },
    });
    expect(editPub.status).toBe(409);
  });

  it("4. Rejects invalid confirmation phrases for Factory Reset (FACTORY RESET) and Settings Reset (RESET SETTINGS)", async () => {
    expect(FACTORY_RESET_CONFIRM_PHRASE).toBe("FACTORY RESET");
    expect(SETTINGS_RESET_CONFIRM_PHRASE).toBe("RESET SETTINGS");

    const badFactory = await runRouter("POST", "/factory-reset/execute", {
      role: UserRole.SUPER_ADMIN,
      body: { operationId: "op-1", confirmationToken: "tok", confirmationPhrase: "WRONG" },
    });
    expect(badFactory.status).toBe(400);

    const badSettings = await runRouter("POST", "/settings-reset/execute", {
      role: UserRole.SUPER_ADMIN,
      body: { operationId: "op-2", confirmationToken: "tok", confirmationPhrase: "WRONG" },
    });
    expect(badSettings.status).toBe(400);

    // Verify resettable vs protected settings separation
    const resettableKeys = RESETTABLE_SETTINGS_CATEGORIES.map((c) => c.key);
    const protectedKeys = PROTECTED_SETTINGS_INFO.map((p) => p.key);
    expect(resettableKeys).toContain("receipt");
    expect(resettableKeys).toContain("printer");
    expect(resettableKeys).toContain("barcodeLabel");
    expect(protectedKeys).toContain("companyProfile");
    expect(protectedKeys).toContain("securityAndAuth");
    expect(protectedKeys).toContain("customerPricing");
    expect(protectedKeys).toContain("taxAndCurrency");
  });
});
