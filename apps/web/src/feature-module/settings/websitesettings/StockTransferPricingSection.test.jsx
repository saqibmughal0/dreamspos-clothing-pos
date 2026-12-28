/**
 * @vitest-environment jsdom
 */
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";
import StockTransferPricingSection from "./StockTransferPricingSection";
import { resolveProductTransferPriceClient } from "../../../core/utils/stockTransferPricing";

const putMock = vi.fn();
vi.mock("../../../core/apiClient", () => ({
  apiClient: {
    put: (...args) => putMock(...args),
  },
}));

describe("StockTransferPricingSection — POS Settings UI & Client Resolver", () => {
  let container;
  let root;

  beforeEach(() => {
    putMock.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  it("renders default INACTIVE (OFF) status and Wholesale Price dropdown with all 4 options", async () => {
    await act(async () => {
      root.render(
        <StockTransferPricingSection
          isSuperAdmin={true}
          initialConfig={{ enabled: false, defaultPricingCategory: "WHOLESALE" }}
        />
      );
    });

    expect(container.textContent).toContain("Stock Transfer Pricing Control");
    expect(container.textContent).toContain("INACTIVE (OFF)");
    const select = container.querySelector("#stock-transfer-pricing-category");
    expect(select.value).toBe("WHOLESALE");
    const optionTexts = Array.from(select.options).map((o) => o.textContent);
    expect(optionTexts).toEqual([
      "Cost Price",
      "Super Wholesale Price",
      "Wholesale Price",
      "Retail / Walk-in Price",
    ]);

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("allows Super Admin to toggle ON, select a category, and save via PUT /settings", async () => {
    putMock.mockResolvedValueOnce({
      data: {
        data: {
          stockTransferPricing: {
            enabled: true,
            defaultPricingCategory: "SUPER_WHOLESALE",
          },
        },
      },
    });
    const onConfigSaved = vi.fn();

    await act(async () => {
      root.render(
        <StockTransferPricingSection
          isSuperAdmin={true}
          initialConfig={{ enabled: false, defaultPricingCategory: "WHOLESALE" }}
          onConfigSaved={onConfigSaved}
        />
      );
    });

    const toggle = container.querySelector("#stock-transfer-pricing-toggle");
    const select = container.querySelector("#stock-transfer-pricing-category");

    await act(async () => {
      toggle.click();
    });
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLSelectElement.prototype,
        "value"
      ).set;
      setter.call(select, "SUPER_WHOLESALE");
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const saveBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent.includes("Save Changes")
    );
    expect(saveBtn.disabled).toBe(false);

    await act(async () => {
      saveBtn.click();
    });

    expect(putMock).toHaveBeenCalledWith("/settings", {
      stockTransferPricing: {
        enabled: true,
        defaultPricingCategory: "SUPER_WHOLESALE",
      },
    });
    expect(container.textContent).toContain("ACTIVE (ON)");
    expect(onConfigSaved).toHaveBeenCalledWith({
      enabled: true,
      defaultPricingCategory: "SUPER_WHOLESALE",
    });

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("disables controls and hides Save button for non-Super Admin users", async () => {
    await act(async () => {
      root.render(
        <StockTransferPricingSection
          isSuperAdmin={false}
          initialConfig={{ enabled: true, defaultPricingCategory: "WHOLESALE" }}
        />
      );
    });

    expect(container.textContent).toContain("ACTIVE (ON)");
    expect(container.querySelector("#stock-transfer-pricing-toggle").disabled).toBe(true);
    expect(container.querySelector("#stock-transfer-pricing-category").disabled).toBe(true);
    const saveBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent.includes("Save Changes")
    );
    expect(saveBtn).toBeUndefined();

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("client price resolver returns configured tier price and blocks missing Wholesale Price", () => {
    const product = {
      articleCode: "AD3078",
      costPrice: 4000,
      superWholesalePrice: 4200,
      wholesalePrice: 4500,
      sellingPrice: 8300,
    };

    expect(
      resolveProductTransferPriceClient(product, {
        enabled: true,
        defaultPricingCategory: "WHOLESALE",
      })
    ).toMatchObject({ valid: true, unitPrice: 4500, pricingLabel: "Wholesale Price" });

    expect(
      resolveProductTransferPriceClient(
        { ...product, wholesalePrice: null },
        { enabled: true, defaultPricingCategory: "WHOLESALE" }
      )
    ).toMatchObject({
      valid: false,
      error:
        "Wholesale Price is not configured for product AD3078. Please configure the Wholesale Price before confirming this stock transfer.",
    });
  });
});
