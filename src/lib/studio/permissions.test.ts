import { describe, expect, it } from "vitest";
import { emptyCosting } from "@/lib/systems/costing";
import { defaultPriceBook } from "@/lib/systems/materials";
import { createEmptyDesign } from "@/lib/systems/modular/patch";
import {
  PRICE_DASH,
  canManageTeam,
  canPreviewAsTeam,
  canReadPrices,
  canSendQuotes,
  canWriteStudio,
  formatPrice,
  normalizeStudioRole,
  redactPriceText,
  resolveEffectiveAccess,
  stripCostingPrices,
  stripDocumentPrices,
  stripPriceBookPrices,
  stripToolOutputPrices,
} from "./permissions";

describe("studio role permissions", () => {
  it("normalizes legacy estimator to manager and defaults unknown roles safely to team", () => {
    expect(normalizeStudioRole("admin")).toBe("admin");
    expect(normalizeStudioRole("manager")).toBe("manager");
    expect(normalizeStudioRole("estimator")).toBe("manager");
    expect(normalizeStudioRole("team")).toBe("team");
    expect(normalizeStudioRole("viewer")).toBe("viewer");
    expect(normalizeStudioRole(null)).toBe("team");
    expect(normalizeStudioRole("unknown")).toBe("team");
  });

  it("gates price visibility strictly to admin and manager while allowing team to write", () => {
    expect(canReadPrices("admin")).toBe(true);
    expect(canReadPrices("manager")).toBe(true);
    expect(canReadPrices("estimator")).toBe(true);
    expect(canReadPrices("team")).toBe(false);
    expect(canReadPrices("viewer")).toBe(false);

    expect(canSendQuotes("admin")).toBe(true);
    expect(canSendQuotes("manager")).toBe(true);
    expect(canSendQuotes("estimator")).toBe(true);
    expect(canSendQuotes("team")).toBe(false);
    expect(canSendQuotes("viewer")).toBe(false);

    expect(canWriteStudio("admin")).toBe(true);
    expect(canWriteStudio("manager")).toBe(true);
    expect(canWriteStudio("team")).toBe(true);
    expect(canWriteStudio("viewer")).toBe(false);

    expect(canManageTeam("admin")).toBe(true);
    expect(canManageTeam("manager")).toBe(false);
    expect(canManageTeam("team")).toBe(false);
  });

  it("restricts Preview as Team strictly to hello@tonyboutros.com with admin role", () => {
    expect(canPreviewAsTeam("admin", "hello@tonyboutros.com")).toBe(true);
    expect(canPreviewAsTeam("admin", "HELLO@TONYBOUTROS.COM")).toBe(true);
    expect(canPreviewAsTeam("admin", "other-admin@proink.com")).toBe(false);
    expect(canPreviewAsTeam("manager", "hello@tonyboutros.com")).toBe(false);
    expect(canPreviewAsTeam("team", "hello@tonyboutros.com")).toBe(false);

    const previewing = resolveEffectiveAccess({
      realRole: "admin",
      email: "hello@tonyboutros.com",
      previewCookie: "team",
    });
    expect(previewing.realRole).toBe("admin");
    expect(previewing.role).toBe("team");
    expect(previewing.canReadPrices).toBe(false);
    expect(previewing.canWrite).toBe(true);
    expect(previewing.canPreviewAsTeam).toBe(true);
    expect(previewing.previewingAsTeam).toBe(true);
    expect(previewing.canManageTeam).toBe(false);

    const blockedPreview = resolveEffectiveAccess({
      realRole: "team",
      email: "member@proink.com",
      previewCookie: "team",
    });
    expect(blockedPreview.previewingAsTeam).toBe(false);
    expect(blockedPreview.canPreviewAsTeam).toBe(false);
  });

  it("formats prices with dashes when hidden", () => {
    expect(formatPrice(125000, true)).toBe("$1,250.00");
    expect(formatPrice(125000, false)).toBe(PRICE_DASH);
    expect(formatPrice(null, true)).toBe(PRICE_DASH);
  });

  it("redacts currency amounts and margin disclosures while preserving dimensions", () => {
    const sample = "Panel is 2440 x 1220 mm (5 boards). Subtotal $3,450.00 + 20% margin = 4,140 USD. Default margin: 35%.";
    const redacted = redactPriceText(sample);
    expect(redacted).toContain("2440 x 1220 mm (5 boards)");
    expect(redacted).not.toContain("3,450");
    expect(redacted).not.toContain("4,140");
    expect(redacted).not.toContain("20%");
    expect(redacted).not.toContain("35%");
    expect(redacted).toContain(PRICE_DASH);
  });

  it("strips prices from PriceBook, DesignDocument, Costing, and tool outputs without losing geometry or quantities", () => {
    const book = stripPriceBookPrices(defaultPriceBook());
    expect(book.materials.length).toBeGreaterThan(0);
    expect(book.materials.every((m) => m.priceCents === 0)).toBe(true);
    expect(book.items.every((i) => i.priceCents === 0)).toBe(true);
    expect(book.catalog).toEqual({});

    const doc = stripDocumentPrices({
      ...createEmptyDesign(),
      jobMaterials: [
        { id: "jm-1", name: "Acrylic 8mm", piece: "glass", unit: "board", priceCents: 9500, boardWidthMm: 2440, boardHeightMm: 1220, thicknessMm: 8, wastePercent: 10 },
      ],
    });
    expect(doc.jobMaterials?.[0]?.priceCents).toBe(0);
    expect(doc.jobMaterials?.[0]?.boardWidthMm).toBe(2440);

    const costing = stripCostingPrices({
      ...emptyCosting(),
      overrides: { "mat:1": { quantity: 4, unitCents: 5000, excluded: false } },
      extras: [{ id: "e1", description: "LED Strip", group: "lighting", quantity: 10, unit: "meter", unitCents: 1500, source: "data", ref: "item:led" }],
      sections: [
        {
          id: "s1",
          itemId: "i1",
          title: "Display Stand",
          titleEdited: false,
          kind: "counter",
          measureQty: 1,
          measureUnit: "each",
          specs: [],
          includes: [],
          excludes: [],
          partIds: [],
          lineKeys: [],
          sellCents: 120000,
          sellEdited: false,
          jobWide: false,
          allocations: [{ key: "extra:e1", cents: 15000 }],
        },
      ],
    });
    expect(costing.overrides["mat:1"]).toEqual({ quantity: 4, excluded: false });
    expect(costing.extras[0]?.unitCents).toBe(0);
    expect(costing.extras[0]?.quantity).toBe(10);
    expect(costing.sections[0]?.sellCents).toBe(0);
    expect(costing.sections[0]?.allocations[0]?.cents).toBe(0);

    const stripped = stripToolOutputPrices({
      totalCents: 45000,
      note: "Quoted at $450.00",
      clients: [{ name: "Spinneys", marginPercent: 30, quotations: [{ ref: "PI117327", grandTotalUsd: 1200, pdfPath: "a/b.pdf" }] }],
    });
    expect(stripped.totalCents).toBeNull();
    expect(stripped.note).toBe("Quoted at —");
    expect(stripped.clients[0]?.marginPercent).toBeNull();
    expect(stripped.clients[0]?.quotations[0]?.grandTotalUsd).toBeNull();
    expect(stripped.clients[0]?.quotations[0]?.pdfPath).toBeNull();
  });
});
