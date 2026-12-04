import { describe, expect, it } from "vitest";
import { emptyCosting, extraKey, type CostLine } from "@/lib/systems/costing";
import { organizeWorkshopCosts } from "./cost-tiers";

function makeLine(overrides: Partial<CostLine> & { key: string; group: CostLine["group"]; totalCents: number }): CostLine {
  return {
    sku: overrides.key,
    description: overrides.key,
    quantity: 1,
    unit: "each",
    unitCostCents: overrides.totalCents,
    origin: "design",
    source: "design",
    baseQuantity: 1,
    baseUnitCents: overrides.totalCents,
    excluded: false,
    priceEdited: false,
    quantityEdited: false,
    ...overrides,
  };
}

describe("organizeWorkshopCosts", () => {
  it("separates Core build from Other costs and sorts categories and lines by cost impact", () => {
    const costing = {
      ...emptyCosting(),
      extras: [
        { id: "e1", description: "LED strip", group: "lighting" as const, quantity: 1, unit: "each", unitCents: 18000, source: "data" as const },
        { id: "e2", description: "Bending", group: "finishing" as const, quantity: 1, unit: "each", unitCents: 16800, source: "new" as const },
        { id: "e3", description: "Power cord", group: "electrical" as const, quantity: 1, unit: "each", unitCents: 800, source: "new" as const },
        { id: "e4", description: "Custom hook", group: "hardware" as const, quantity: 2, unit: "each", unitCents: 0, source: "manual" as const },
      ],
    };

    const lines: CostLine[] = [
      makeLine({ key: "b1", group: "materials", description: "MDF 17 mm", totalCents: 4000 }),
      makeLine({ key: "b2", group: "materials", description: "Metal 1.1 mm", totalCents: 5122 }),
      makeLine({ key: "l1", group: "labor", description: "CNC + carpentry", totalCents: 30000 }),
      makeLine({ key: extraKey("e2"), group: "finishing", description: "Bending", totalCents: 16800, origin: "extra" }),
      makeLine({ key: extraKey("e1"), group: "lighting", description: "LED strip", totalCents: 18000, origin: "extra" }),
      makeLine({ key: extraKey("e3"), group: "electrical", description: "Power cord", totalCents: 800, origin: "extra" }),
      makeLine({ key: extraKey("e4"), group: "hardware", description: "Custom hook", unitCostCents: 0, totalCents: 0, origin: "extra" }),
    ];

    const subtotal = lines.reduce((sum, line) => sum + line.totalCents, 0);
    const result = organizeWorkshopCosts(lines, costing, subtotal);

    expect(result.tiers.map((tier) => tier.id)).toEqual(["core", "other"]);
    // Core build sorted highest cost first: labor ($300) -> finishing ($168) -> materials ($91.22)
    expect(result.tiers[0].groups.map((cat) => cat.group)).toEqual(["labor", "finishing", "materials"]);
    // Inside materials: Metal ($51.22) before MDF ($40.00)
    expect(result.tiers[0].groups[2].lines.map((line) => line.description)).toEqual(["Metal 1.1 mm", "MDF 17 mm"]);
    // Other costs sorted highest cost first: lighting ($180) -> electrical ($8) -> hardware ($0)
    expect(result.tiers[1].groups.map((cat) => cat.group)).toEqual(["lighting", "electrical", "hardware"]);

    // Review list puts missing ($0) first, then estimates highest-cost first
    expect(result.reviewItems.map((item) => [item.line.description, item.kind])).toEqual([
      ["Custom hook", "missing"],
      ["Bending", "estimate"],
      ["Power cord", "estimate"],
    ]);
  });

  it("omits empty tiers and puts all-excluded categories at the bottom", () => {
    const lines: CostLine[] = [
      makeLine({ key: "b1", group: "materials", totalCents: 5000, excluded: true }),
      makeLine({ key: "l1", group: "labor", totalCents: 12000 }),
    ];
    const result = organizeWorkshopCosts(lines, emptyCosting(), 12000);
    expect(result.tiers).toHaveLength(1);
    expect(result.tiers[0].id).toBe("core");
    expect(result.tiers[0].groups.map((cat) => cat.group)).toEqual(["labor", "materials"]);
    expect(result.tiers[0].groups[1].allExcluded).toBe(true);
    expect(result.reviewItems).toHaveLength(0);
  });
});
