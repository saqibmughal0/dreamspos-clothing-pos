import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import path from "path";
import { StockLifecycleService } from "../src/modules/inventory/stockLifecycle.service";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";

describe("INVENTORY Role Stock Receiving Restriction", () => {
  it("1. Route layer excludes INVENTORY from POST /transfers/:id/receive while keeping GET /receiving, slip, and transfer draft/dispatch routes", () => {
    const routesPath = path.resolve(__dirname, "../src/modules/inventory/inventory.routes.ts");
    const source = fs.readFileSync(routesPath, "utf-8");

    expect(source).toContain("const stockReceiveRoles = [");
    const blockStart = source.indexOf("const stockReceiveRoles = [");
    const blockEnd = source.indexOf("];", blockStart);
    const receiveRolesBlock = source.slice(blockStart, blockEnd);

    expect(receiveRolesBlock).not.toContain("UserRole.INVENTORY,");
    expect(receiveRolesBlock).toContain("UserRole.SUPER_ADMIN");
    expect(receiveRolesBlock).toContain("UserRole.ADMIN");
    expect(receiveRolesBlock).toContain("UserRole.STORE_MANAGER");
    expect(receiveRolesBlock).toContain("UserRole.CASHIER");

    expect(source).toContain(
      'inventoryRouter.post("/transfers/:id/receive", requireRoles(stockReceiveRoles), stockLifecycleController.receiveTransfer);'
    );
    // Preserves INVENTORY access to monitoring, slips, and transfer creation/dispatch
    expect(source).toContain('inventoryRouter.get("/receiving", stockLifecycleController.listReceiving);');
    expect(source).toContain('inventoryRouter.get("/receiving/:transferId/slip", stockLifecycleController.getReceivingSlip);');
    expect(source).toContain('inventoryRouter.post("/transfers/draft", requireRoles(adjustmentWriteRoles)');
    expect(source).toContain('inventoryRouter.post("/transfers/:id/dispatch", requireRoles(adjustmentWriteRoles)');
  });

  it("2. Service layer rejects branch INVENTORY and Central INVENTORY receiveTransfer calls with HTTP 403 Forbidden", async () => {
    const svc = new StockLifecycleService();
    const origFindUnique = prisma.user.findUnique;

    try {
      (prisma.user as any).findUnique = vi.fn(async ({ where }: any) => {
        if (where.id === "u-inv-central") {
          return {
            name: "Central Inventory",
            email: "central@bilal.com",
            storeId: null,
            isActive: true,
            role: { name: "INVENTORY" },
          };
        }
        return {
          name: "Branch Inventory",
          email: "branch-inv@bilal.com",
          storeId: "store-1",
          isActive: true,
          role: { name: "INVENTORY" },
        };
      });

      const payload = {
        items: [
          {
            transferItemId: "item-1",
            actualReceivedQty: 10,
            damagedQty: 1,
            missingQty: 0,
          },
        ],
      };

      await expect(
        svc.receiveTransfer("comp-1", "trf-1", payload, "u-inv-branch", {
          id: "u-inv-branch",
          role: UserRole.INVENTORY,
          storeId: "store-1",
          branchScope: "SINGLE_STORE",
        })
      ).rejects.toMatchObject({ statusCode: 403 });

      await expect(
        svc.receiveTransfer("comp-1", "trf-1", payload, "u-inv-central", {
          id: "u-inv-central",
          role: UserRole.INVENTORY,
          storeId: null,
          branchScope: "CENTRAL",
        })
      ).rejects.toMatchObject({ statusCode: 403 });
    } finally {
      (prisma.user as any).findUnique = origFindUnique;
    }
  });
});
