import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import BranchPricingAccessSection from "./BranchPricingAccessSection";

describe("BranchPricingAccessSection UI", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", {
      getItem: (k) => (k === "user" ? JSON.stringify({ role: "SUPER_ADMIN", name: "Super Admin" }) : null),
      setItem: () => {},
      removeItem: () => {},
    });
  });

  it("renders Branch-Based Pricing Category Access heading, description, toggle OFF by default, and action buttons", () => {
    const html = renderToStaticMarkup(React.createElement(BranchPricingAccessSection));
    expect(html).toContain("Branch-Based Pricing Category Access");
    expect(html).toContain("Control which customer pricing categories cashiers can access at each store or branch.");
    expect(html).toContain("OFF (Default)");
    expect(html).toContain("Configure Branch Access");
    expect(html).toContain("Add Branch Rule");
    expect(html).toContain("Save Changes");
  });
});
