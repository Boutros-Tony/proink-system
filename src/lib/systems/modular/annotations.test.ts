import { describe, expect, it } from "vitest";
import { buildViewportAnnotations, formatAnnotationMm } from "./annotations";
import { compileDesign } from "./compile";
import { createEmptyDesign } from "./patch";
import type { DesignDocument, ScenePart } from "./schema";

function makePart(overrides: Partial<ScenePart> & Pick<ScenePart, "id" | "name">): ScenePart {
  return {
    shape: "box",
    x: 0,
    y: 0,
    z: 0,
    width: 100,
    height: 100,
    depth: 100,
    material: "paint",
    ...overrides,
  };
}

describe("buildViewportAnnotations", () => {
  it("returns no annotations for an empty design", () => {
    const doc = createEmptyDesign();
    const model = compileDesign(doc);
    expect(buildViewportAnnotations(doc, model)).toEqual([]);
  });

  it("annotates overall W, D, H for a single box and floor clearance when elevated", () => {
    const doc: DesignDocument = {
      ...createEmptyDesign(),
      assembled: true,
      envelope: { width: 1200, depth: 500, height: 1000 },
      parts: [makePart({ id: "p1", name: "Counter", x: 0, y: 150, z: 0, width: 1200, height: 850, depth: 500 })],
    };
    const model = compileDesign(doc);
    const annotations = buildViewportAnnotations(doc, model);

    const overall = annotations.filter((item) => item.kind === "overall");
    expect(overall).toHaveLength(3);
    expect(overall.find((item) => item.axis === "x")?.label).toBe("1,200 mm");
    expect(overall.find((item) => item.axis === "y")?.label).toBe("850 mm");
    expect(overall.find((item) => item.axis === "z")?.label).toBe("500 mm");

    const floorSpace = annotations.find((item) => item.kind === "space" && item.axis === "y");
    expect(floorSpace?.valueMm).toBe(150);
    expect(floorSpace?.label).toBe("150 mm");
  });

  it("uses diameter prefix for a single cylinder and omits duplicate depth", () => {
    const doc: DesignDocument = {
      ...createEmptyDesign(),
      assembled: true,
      envelope: { width: 600, depth: 600, height: 900 },
      parts: [makePart({ id: "cyl", name: "Podium", shape: "cylinder", x: 0, y: 0, z: 0, width: 600, height: 900, depth: 600 })],
    };
    const model = compileDesign(doc);
    const annotations = buildViewportAnnotations(doc, model);

    const overall = annotations.filter((item) => item.kind === "overall");
    expect(overall).toHaveLength(2);
    expect(overall.find((item) => item.axis === "x")?.label).toBe("Ø 600 mm");
    expect(overall.find((item) => item.axis === "y")?.label).toBe("900 mm");
  });

  it("detects vertical shelf clear heights and internal clear width on a shelving stand", () => {
    const doc: DesignDocument = {
      ...createEmptyDesign(),
      assembled: true,
      envelope: { width: 1000, depth: 400, height: 1800 },
      parts: [
        makePart({ id: "left", name: "Left side", x: 0, y: 0, z: 0, width: 18, height: 1800, depth: 400 }),
        makePart({ id: "right", name: "Right side", x: 982, y: 0, z: 0, width: 18, height: 1800, depth: 400 }),
        makePart({ id: "back", name: "Back panel", x: 18, y: 0, z: 0, width: 964, height: 1800, depth: 18 }),
        makePart({ id: "s1", name: "Shelf 1", x: 18, y: 400, z: 18, width: 964, height: 18, depth: 382 }),
        makePart({ id: "s2", name: "Shelf 2", x: 18, y: 800, z: 18, width: 964, height: 18, depth: 382 }),
        makePart({ id: "top", name: "Top shelf", x: 18, y: 1250, z: 18, width: 964, height: 18, depth: 382 }),
      ],
    };
    const model = compileDesign(doc);
    const annotations = buildViewportAnnotations(doc, model);

    const ySpaces = annotations.filter((item) => item.kind === "space" && item.axis === "y").map((item) => Math.round(item.valueMm));
    expect(ySpaces).toContain(400); // floor to shelf 1
    expect(ySpaces).toContain(382); // shelf 1 top (418) to shelf 2 bottom (800)
    expect(ySpaces).toContain(432); // shelf 2 top (818) to top shelf bottom (1250)

    const xSpaces = annotations.filter((item) => item.kind === "space" && item.axis === "x").map((item) => Math.round(item.valueMm));
    expect(xSpaces).toContain(964); // internal clear width between left and right uprights
  });

  it("deduplicates identical spaces across repeated rows and highlights selected element clearances", () => {
    const parts: ScenePart[] = [
      makePart({ id: "a1", name: "Col 1 Row 1", x: 0, y: 0, z: 0, width: 100, height: 100, depth: 100 }),
      makePart({ id: "a2", name: "Col 2 Row 1", x: 300, y: 0, z: 0, width: 100, height: 100, depth: 100 }),
      makePart({ id: "b1", name: "Col 1 Row 2", x: 0, y: 400, z: 0, width: 100, height: 100, depth: 100 }),
      makePart({ id: "b2", name: "Col 2 Row 2", x: 300, y: 400, z: 0, width: 100, height: 100, depth: 100 }),
    ];
    const doc: DesignDocument = {
      ...createEmptyDesign(),
      assembled: true,
      envelope: { width: 400, depth: 100, height: 500 },
      parts,
    };
    const model = compileDesign(doc);

    const unselected = buildViewportAnnotations(doc, model);
    // Both columns have the exact same vertical interval [100, 400] => deduplicated to 1 vertical gap of 300 mm
    const yGaps = unselected.filter((item) => item.kind === "space" && item.axis === "y" && Math.round(item.valueMm) === 300);
    expect(yGaps).toHaveLength(1);
    // Both rows have the exact same horizontal interval [100, 300] => deduplicated to 1 horizontal gap of 200 mm
    const xGaps = unselected.filter((item) => item.kind === "space" && item.axis === "x" && Math.round(item.valueMm) === 200);
    expect(xGaps).toHaveLength(1);

    // Selecting b2 reports its selected sizes + clearances to b1 (left 200 mm) and a2 (below 300 mm)
    const selected = buildViewportAnnotations(doc, model, { selectedIds: ["b2"] });
    const selAnnotations = selected.filter((item) => item.selected);
    expect(selAnnotations.find((item) => item.kind === "size" && item.axis === "x")?.valueMm).toBe(100);
    expect(selAnnotations.find((item) => item.kind === "space" && item.axis === "x")?.valueMm).toBe(200);
    expect(selAnnotations.find((item) => item.kind === "space" && item.axis === "y")?.valueMm).toBe(300);
  });

  it("annotates walkway depth between a back wall and a front counter", () => {
    const doc: DesignDocument = {
      ...createEmptyDesign(),
      assembled: true,
      envelope: { width: 3000, depth: 2000, height: 2400 },
      parts: [
        makePart({ id: "wall", name: "Back wall", x: 0, y: 0, z: 0, width: 3000, height: 2400, depth: 100, group: "wall" }),
        makePart({ id: "counter", name: "Counter", x: 900, y: 0, z: 1400, width: 1200, height: 1000, depth: 600, group: "counter" }),
      ],
      groups: { wall: "Back wall", counter: "Counter" },
    };
    const model = compileDesign(doc);
    const annotations = buildViewportAnnotations(doc, model);

    const walkway = annotations.find((item) => item.kind === "space" && item.axis === "z");
    expect(walkway?.valueMm).toBe(1300); // 1400 - 100
    expect(walkway?.label).toBe("1,300 mm");

    const counterWidth = annotations.find((item) => item.kind === "size" && item.axis === "x" && Math.round(item.valueMm) === 1200);
    expect(counterWidth?.label).toBe("1,200 mm");
  });

  it("formats millimeter values cleanly", () => {
    expect(formatAnnotationMm(600)).toBe("600 mm");
    expect(formatAnnotationMm(1250)).toBe("1,250 mm");
    expect(formatAnnotationMm(17.5)).toBe("17.5 mm");
  });
});
