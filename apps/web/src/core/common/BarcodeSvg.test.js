import { describe, it, expect } from "vitest";
import { encodeCode128B, buildCode128SvgMarkup, buildQrSvgMarkup } from "./BarcodeSvg";
import { buildQrPrintDocumentHtml } from "../../feature-module/inventory/qrcode";

describe("Code128 Barcode & QR Code SVG Generation", () => {
  it("encodes Code128B with Start B, payload, checksum, and Stop pattern", () => {
    const bits = encodeCode128B("ART-2026-01");
    expect(bits.startsWith("11010010000")).toBe(true);
    expect(bits.endsWith("1100011101011")).toBe(true);
    expect(bits.length).toBe(156);
  });

  it("renders +15% wider (1.725) and +20% taller (53px) centered Barcode SVG with 10-module quiet zones", () => {
    const svg = buildCode128SvgMarkup("ART-2026-01");
    expect(svg).toContain('height="53"');
    expect(svg).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(svg).toContain('shape-rendering="crispEdges"');
    expect(svg).toContain("margin:0 auto");
    expect(svg).toContain('viewBox="0 0 303.6 53"');
    expect(svg).toContain('x="17.25"');
  });

  it("renders square QR SVG with 4-module quiet zones and crispEdges", () => {
    const svg = buildQrSvgMarkup("ART-2026-01", { size: 128, quietZoneModules: 4 });
    expect(svg).toContain('width="128" height="128"');
    expect(svg).toContain('viewBox="0 0 29 29"');
    expect(svg).toContain('shape-rendering="crispEdges"');
    expect(svg).toContain("aspect-ratio:1/1");
  });

  it("generates an isolated QR print document with zero app header/footer/logo/copyright elements", () => {
    const html = buildQrPrintDocumentHtml(
      [{ id: "p1", name: "Silk Kurta", sku: "SKU-001", barcode: "ART-2026-01", price: 4500, qty: 2 }],
      { showRef: true, qrSize: 128 }
    );
    expect((html.match(/class="qr-label"/g) || []).length).toBe(2);
    expect(html).toContain("Silk Kurta");
    expect(html).toContain("SKU-001");
    expect(html).toContain("Rs 4,500");
    expect(html).not.toMatch(/M\.?\s*Bilal/i);
    expect(html).not.toMatch(/Blank Slate/i);
    expect(html).not.toMatch(/All rights reserved/i);
    expect(html).not.toContain("sidebar");
    expect(html).not.toContain("page-wrapper");

    const htmlNoRef = buildQrPrintDocumentHtml(
      [{ id: "p1", name: "Silk Kurta", sku: "SKU-001", barcode: "ART-2026-01", price: 4500, qty: 1 }],
      { showRef: false, qrSize: 128 }
    );
    expect((htmlNoRef.match(/class="qr-label"/g) || []).length).toBe(1);
    expect(htmlNoRef).not.toContain("SKU-001");
  });
});
