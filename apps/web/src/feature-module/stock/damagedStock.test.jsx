import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";
import DamagedStock from "./damagedStock";
import * as rbac from "../../core/utils/rbac";

vi.mock("../../core/apiClient", () => ({
  apiClient: {
    get: vi.fn().mockResolvedValue({ data: { success: true, data: { summary: { totalRecords: 0, openDamagedQty: 0 }, items: [] } } }),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("../../core/common/footer/commonFooter", () => ({ default: () => null }));

describe("DamagedStock page & status filters", () => {
  it("renders RETURNED_TO_SUPPLIER and REVERSED options in Status filter and preserves existing layout", () => {
    vi.spyOn(rbac, "isSuperAdminUser").mockReturnValue(true);
    const html = renderToStaticMarkup(<DamagedStock />);
    expect(html).toContain("Damaged Stock");
    expect(html).toContain("Report Damaged Stock");
    expect(html).toContain("Total Damage Records");
    expect(html).toContain("Open Damaged Qty");
    expect(html).toContain("Returned to Supplier");
    expect(html).toContain("Reversed");
  });
});
