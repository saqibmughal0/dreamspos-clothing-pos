// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../core/apiClient", () => ({
  apiClient: {
    get: vi.fn(),
  },
}));

vi.mock("../../core/common/footer/commonFooter", () => ({
  default: () => React.createElement("div", { "data-testid": "footer" }),
}));
vi.mock("../../core/common/tooltip-content/refresh", () => ({
  default: () => React.createElement("li"),
}));
vi.mock("../../core/common/tooltip-content/collapes", () => ({
  default: () => React.createElement("li"),
}));

import { apiClient } from "../../core/apiClient";
import PrintBarcode, {
  MAX_PREVIEW_LABELS,
  parsePositiveLabelQty,
  buildBarcodeLabelsHtml,
} from "./printbarcode";

describe("PrintBarcode — Editable Labels Qty & Large-Batch Printing", () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    apiClient.get.mockImplementation(async (url) => {
      if (url === "/catalog/warehouses") {
        return { data: { data: { items: [{ id: "wh-1", name: "Main Warehouse" }] } } };
      }
      if (url === "/catalog/stores") {
        return { data: { data: { items: [{ id: "st-1", name: "Azam Market" }] } } };
      }
      if (url === "/products") {
        return {
          data: {
            data: {
              items: [
                { id: "p-1", name: "Ladies Kurta", sku: "SKU-01", barcode: "BC-0001", sellingPrice: 2500 },
                { id: "p-2", name: "Cotton Suit", sku: "SKU-02", barcode: "BC-0002", sellingPrice: 4200 },
              ],
            },
          },
        };
      }
      return { data: { data: { items: [] } } };
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.clearAllMocks();
  });

  it("1. parsePositiveLabelQty accepts positive whole numbers and rejects empty, zero, negative, decimal, and non-numeric values", () => {
    expect(parsePositiveLabelQty("1")).toEqual({ valid: true, value: 1, error: "" });
    expect(parsePositiveLabelQty("10")).toEqual({ valid: true, value: 10, error: "" });
    expect(parsePositiveLabelQty("100")).toEqual({ valid: true, value: 100, error: "" });
    expect(parsePositiveLabelQty("500")).toEqual({ valid: true, value: 500, error: "" });
    expect(parsePositiveLabelQty(" 1000 ")).toEqual({ valid: true, value: 1000, error: "" });

    expect(parsePositiveLabelQty("").valid).toBe(false);
    expect(parsePositiveLabelQty("0").valid).toBe(false);
    expect(parsePositiveLabelQty("-5").valid).toBe(false);
    expect(parsePositiveLabelQty("12.5").valid).toBe(false);
    expect(parsePositiveLabelQty("1e2").valid).toBe(false);
    expect(parsePositiveLabelQty("abc").valid).toBe(false);
  });

  it("2. buildBarcodeLabelsHtml generates exact label count (e.g. 500 + 12 = 512) efficiently with Code128 SVG", () => {
    const start = Date.now();
    const html = buildBarcodeLabelsHtml(
      [
        { id: "p-1", name: "Ladies Kurta", barcode: "BC-0001", price: 2500, qtyInput: "500" },
        { id: "p-2", name: "Cotton Suit", barcode: "BC-0002", price: 4200, qtyInput: "12" },
      ],
      {
        activeStoreName: "Azam Market",
        showStoreName: true,
        showProductName: true,
        showPrice: true,
      }
    );
    const elapsedMs = Date.now() - start;

    const labelMatches = html.match(/class="barcode-label"/g) || [];
    const prod1Matches = html.match(/BC-0001/g) || [];
    const prod2Matches = html.match(/BC-0002/g) || [];

    expect(labelMatches.length).toBe(512);
    expect(prod1Matches.length).toBe(500);
    expect(prod2Matches.length).toBe(12);
    expect(html).toContain("<svg");
    expect(elapsedMs).toBeLessThan(500);
  });

  it("3. Supports manual typing, temporary clearing, invalid-qty print blocking, +/- buttons, independent product quantities, and capped smooth preview", async () => {
    await act(async () => {
      root.render(React.createElement(PrintBarcode));
    });

    // Click both product quick-add buttons
    const addButtons = Array.from(container.querySelectorAll("button")).filter((b) =>
      b.textContent.includes("Ladies Kurta") || b.textContent.includes("Cotton Suit")
    );
    expect(addButtons.length).toBe(2);

    await act(async () => {
      addButtons[0].click();
      addButtons[1].click();
    });

    const input1 = container.querySelector('input[aria-label="Labels Qty for Ladies Kurta"]');
    const input2 = container.querySelector('input[aria-label="Labels Qty for Cotton Suit"]');
    expect(input1).toBeTruthy();
    expect(input2).toBeTruthy();
    expect(input1.value).toBe("1");
    expect(input2.value).toBe("1");

    const setNativeValue = (el, value) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };

    // Temporarily clear input1 -> Print button disabled
    await act(async () => {
      setNativeValue(input1, "");
    });
    const printBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent.includes("Print Barcodes")
    );
    expect(printBtn.disabled).toBe(true);

    // Invalid decimal / zero / negative -> Print button disabled
    for (const badVal of ["0", "-10", "3.5"]) {
      await act(async () => {
        setNativeValue(input1, badVal);
      });
      expect(printBtn.disabled).toBe(true);
    }

    // Type 500 for product 1 and 10 for product 2 -> independent quantities, print enabled with (510)
    await act(async () => {
      setNativeValue(input1, "500");
      setNativeValue(input2, "10");
    });
    expect(input1.value).toBe("500");
    expect(input2.value).toBe("10");
    expect(printBtn.disabled).toBe(false);
    expect(printBtn.textContent).toContain("510");

    // Preview capped at MAX_PREVIEW_LABELS (24) with informative banner
    expect(container.textContent).toContain(`Showing ${MAX_PREVIEW_LABELS} of 510 labels`);

    // Plus & Minus buttons still work cleanly on typed value
    const incBtn1 = container.querySelector('button[aria-label="Increase quantity for Ladies Kurta"]');
    const decBtn1 = container.querySelector('button[aria-label="Decrease quantity for Ladies Kurta"]');
    await act(async () => {
      incBtn1.click();
    });
    expect(input1.value).toBe("501");
    await act(async () => {
      decBtn1.click();
    });
    expect(input1.value).toBe("500");
  });
});
