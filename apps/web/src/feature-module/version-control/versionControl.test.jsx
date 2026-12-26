import { describe, it, expect } from "vitest";
import { APP_VERSION_INFO } from "@dreamspos/shared";
import { SidebarData } from "../../core/json/siderbar_data";
import { filterSidebarDataForRole, isRouteAllowedForRole } from "../../core/utils/rbac";

describe("ALFAPOS Version Control — Sidebar Structure & Role-Based Access", () => {
  it("displays dynamic installed version and all 7 submenus for SUPER_ADMIN", () => {
    const filtered = filterSidebarDataForRole(SidebarData, "SUPER_ADMIN");
    const vcSection = filtered.find((s) => s.label === "Version Control");
    expect(vcSection).toBeTruthy();

    const rootMenu = vcSection.submenuItems[0];
    expect(rootMenu.label).toBe(`${APP_VERSION_INFO.softwareName} v${APP_VERSION_INFO.version}`);
    expect(rootMenu.submenu).toBe(true);

    const labels = rootMenu.submenuItems.map((i) => i.label);
    expect(labels).toEqual([
      "Version Overview",
      "Release History",
      "What's New",
      "Manage Releases",
      "Backup & Restore",
      "Settings Reset",
      "Factory Reset",
    ]);
  });

  it("exposes only read-only Version Overview, Release History & What's New to non-Super-Admin roles and blocks maintenance routes", () => {
    for (const role of ["ADMIN", "STORE_MANAGER", "CASHIER", "ACCOUNTANT", "INVENTORY", "SUPERVISOR"]) {
      const filtered = filterSidebarDataForRole(SidebarData, role);
      const vcSection = filtered.find((s) => s.label === "Version Control");
      expect(vcSection).toBeTruthy();
      const labels = vcSection.submenuItems[0].submenuItems.map((i) => i.label);
      expect(labels).toEqual(["Version Overview", "Release History", "What's New"]);

      expect(isRouteAllowedForRole("/version-control", role)).toBe(true);
      expect(isRouteAllowedForRole("/version-control/releases", role)).toBe(true);
      expect(isRouteAllowedForRole("/version-control/whats-new", role)).toBe(true);

      expect(isRouteAllowedForRole("/version-control/manage", role)).toBe(false);
      expect(isRouteAllowedForRole("/version-control/backups", role)).toBe(false);
      expect(isRouteAllowedForRole("/version-control/settings-reset", role)).toBe(false);
      expect(isRouteAllowedForRole("/version-control/factory-reset", role)).toBe(false);
    }
  });
});
