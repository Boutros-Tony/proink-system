import { describe, expect, it } from "vitest";
import { finishingLines } from "../systems/finishing";
import { defaultPriceBook } from "../systems/materials";
import type { ScenePart } from "../systems/modular/schema";
import { buildCuttingPlan, bladeFor, tallyText, type CuttingMaterial } from "./cutting";

function sheet(id: string, name: string, width: number, height: number, priceCents: number, piece: CuttingMaterial["piece"] = "paint"): CuttingMaterial {
  return { id, name, piece, unit: "board", priceCents, boardWidthMm: width, boardHeightMm: height, thicknessMm: 18, wastePercent: 15 };
}

function panel(id: string, name: string, width: number, height: number, material: ScenePart["material"] = "paint", depth = 18): ScenePart {
  return { id, name, shape: "box", x: 0, y: 0, z: 0, width, height, depth, material };
}

describe("cutting plan", () => {
  const paint = [
    sheet("big", "Painted board 2 × 2 m", 2000, 2000, 10000),
    sheet("small", "Painted board 1 × 1 m", 1000, 1000, 4000),
  ];

  it("covers a 3 × 3 m panel with one 2 × 2 m board and five 1 × 1 m boards", () => {
    const plan = buildCuttingPlan([panel("wall", "Back panel", 3000, 3000)], paint);
    const group = plan.groups[0];
    const counts = Object.fromEntries(group.tally.map((line) => [line.id, line.count]));
    expect(counts).toEqual({ big: 1, small: 5 });
    expect(group.usedPercent).toBe(100);
    expect(group.oversize).toEqual(["Back panel"]);
    expect(tallyText(group)).toBe("1 board of 2 × 2 m and 5 boards of 1 × 1 m");
    expect(group.blade.kerfMm).toBe(4);
  });

  it("still starts from the large board when the small one is cheaper", () => {
    const dear = [sheet("big", "Painted board 2 × 2 m", 2000, 2000, 20000), sheet("small", "Painted board 1 × 1 m", 1000, 1000, 1000)];
    const plan = buildCuttingPlan([panel("wall", "Back panel", 3000, 3000)], dear);
    const counts = Object.fromEntries(plan.groups[0].tally.map((line) => [line.id, line.count]));
    expect(counts).toEqual({ big: 1, small: 5 });
  });

  it("fills the larger sheet first and uses the smaller sheet for the leftover", () => {
    const big = sheet("big", "Painted board 1800 × 3600", 1800, 3600, 10000);
    const small = sheet("small", "Painted board 1220 × 2440", 1220, 2440, 6000);
    const panels = Array.from({ length: 13 }, (_, index) => panel(`p${index}`, `Panel ${index + 1}`, 1100, 1700));
    const onlyBig = buildCuttingPlan(panels, [big]);
    expect(onlyBig.groups[0].tally).toEqual([expect.objectContaining({ id: "big", count: 5 })]);
    const both = buildCuttingPlan(panels, [big, small]);
    const counts = Object.fromEntries(both.groups[0].tally.map((line) => [line.id, line.count]));
    expect(counts).toEqual({ big: 4, small: 1 });
  });

  it("does not put two 1 m pieces on a 2 m board when the saw kerf will not allow it", () => {
    const plan = buildCuttingPlan([panel("strip", "Strip", 3000, 1000)], paint);
    const counts = Object.fromEntries(plan.groups[0].tally.map((line) => [line.id, line.count]));
    expect(counts).toEqual({ small: 3 });
    expect(plan.groups[0].usedPercent).toBe(100);
  });

  it("uses a second large board when the pieces cannot share one", () => {
    const onlyBig = [sheet("big", "MDF 2 × 2 m", 2000, 2000, 10000, "mdf")];
    const plan = buildCuttingPlan(
      [panel("a", "Side", 1800, 1000, "mdf"), panel("b", "Shelf", 1800, 1000, "mdf")],
      onlyBig,
    );
    expect(plan.groups[0].tally).toEqual([expect.objectContaining({ id: "big", count: 2 })]);
  });

  it("nests small pieces onto one board", () => {
    const onlyBig = [sheet("big", "MDF 2 × 2 m", 2000, 2000, 10000, "mdf")];
    const plan = buildCuttingPlan(
      [
        panel("a", "Shelf", 900, 400, "mdf"),
        panel("b", "Shelf", 900, 400, "mdf"),
        panel("c", "Shelf", 900, 400, "mdf"),
        panel("d", "Shelf", 900, 400, "mdf"),
      ],
      onlyBig,
    );
    expect(plan.groups[0].boards).toHaveLength(1);
  });

  it("joins a piece that is longer than every sheet", () => {
    const onlyBig = [sheet("big", "MDF 2 × 2 m", 2000, 2000, 10000, "mdf")];
    const plan = buildCuttingPlan([panel("long", "Long rail", 2600, 400, "mdf")], onlyBig);
    expect(plan.groups[0].oversize).toEqual(["Long rail"]);
    const pieces = plan.groups[0].boards.flatMap((board) => board.pieces);
    expect(pieces.some((piece) => piece.joinCount && piece.joinCount > 1)).toBe(true);
    expect(pieces.reduce((sum, piece) => sum + piece.width, 0)).toBe(2600);
  });

  it("suggests a sheet when the material is not in the price book", () => {
    const plan = buildCuttingPlan([panel("a", "Plexi logo", 800, 400, "glass")], []);
    const group = plan.groups[0];
    expect(group.suggested).toBe(true);
    expect(group.blade.id).toBe("acrylic");
    expect(group.boards.length).toBeGreaterThan(0);
    expect(group.suggestionNote).toMatch(/Materials/);
  });

  it("cuts acrylic pieces from the acrylic sheet in Materials, next to the painted boards", () => {
    const acrylic = sheet("acrylic-3", "Acrylic sheet 3 mm", 2440, 1220, 11000, null);
    const strips = Array.from({ length: 21 }, (_, index) => ({ ...panel(`lip${index}`, `Shelf lip ${index + 1}`, 1000, 60, "glass"), depth: 3, materialId: "acrylic-3" }));
    const plan = buildCuttingPlan([panel("back", "Back panel", 1000, 1900), ...strips], [...paint, acrylic]);
    expect(plan.groups).toHaveLength(2);
    const cut = plan.groups.find((group) => group.id === "row:acrylic-3")!;
    expect(cut.suggested).toBe(false);
    expect(cut.blade.id).toBe("acrylic");
    expect(cut.tally).toEqual([expect.objectContaining({ id: "acrylic-3", count: 1 })]);
    expect(cut.boards[0].pieces).toHaveLength(21);
    const painted = plan.groups.find((group) => group.id !== "row:acrylic-3")!;
    expect(painted.partIds).toEqual(["back"]);
  });

  it("picks the blade from the material", () => {
    expect(bladeFor("mdf", ["MDF board"]).kerfMm).toBe(4);
    expect(bladeFor("glass", ["Tempered glass"]).id).toBe("glass");
    expect(bladeFor("glass", ["Plexi letters S I C"]).id).toBe("acrylic");
    expect(bladeFor("metal", ["Aluminum sheet"]).id).toBe("metal");
  });
});

describe("shared boards", () => {
  const book = defaultPriceBook();

  it("cuts 41 painted panels and one raw rib from two large MDF boards, and paints only the panels", () => {
    const painted = Array.from({ length: 41 }, (_, index) => panel(`p${index}`, `Panel ${index + 1}`, 2900, 83, "paint", 17));
    const rib = panel("rib", "Plinth centre rib", 970, 80, "mdf", 17);
    const parts = [...painted, rib];
    const plan = buildCuttingPlan(parts, book.materials);
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0].partIds).toHaveLength(42);
    expect(plan.groups[0].boards).toHaveLength(2);
    expect(plan.groups[0].tally).toEqual([expect.objectContaining({ id: "mdf-17-3660x1830", count: 2 })]);
    const lines = finishingLines(parts, book);
    expect(lines.find((line) => line.key === "FIN-fin-paint")?.description).toContain("41 pieces");
    expect(lines.find((line) => line.key === "FIN-fin-primer")?.description).toContain("41 pieces");
  });

  it("keeps a painted piece named like glass or metal on the MDF boards", () => {
    const plan = buildCuttingPlan(
      [panel("frame", "Mirror frame", 500, 400, "paint", 17), panel("backer", "Metal bracket support", 500, 400, "paint", 17)],
      book.materials,
    );
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0].suggested).toBe(false);
    expect(plan.groups[0].blade.id).toBe("panel");
    expect(plan.groups[0].tally.every((line) => book.materials.find((material) => material.id === line.id)?.piece === "mdf")).toBe(true);
  });

  it("packs sheet metal, plywood, and a named acrylic sheet on their own boards", () => {
    const steel: CuttingMaterial = {
      id: "steel-2",
      name: "Steel sheet 2 mm",
      piece: "metal",
      unit: "board",
      priceCents: 8000,
      boardWidthMm: 2500,
      boardHeightMm: 1250,
      thicknessMm: 2,
      wastePercent: 10,
    };
    const plan = buildCuttingPlan(
      [
        panel("m1", "Mirror frame", 1000, 500, "metal", 2),
        panel("m2", "Bracket", 1000, 500, "metal", 2),
        panel("ply", "Metal bracket backer", 1000, 500, "wood", 18),
        { ...panel("a1", "Acrylic shelf support", 400, 200, "glass", 2), materialId: "acrylic-clear-2" },
        { ...panel("a2", "Acrylic shelf support 2", 400, 200, "glass", 2), materialId: "acrylic-clear-2" },
      ],
      [...book.materials, steel],
    );
    const metal = plan.groups.find((group) => group.partIds.includes("m1"))!;
    expect(metal.suggested).toBe(false);
    expect(metal.partIds.sort()).toEqual(["m1", "m2"]);
    expect(metal.tally).toEqual([expect.objectContaining({ id: "steel-2", count: 1 })]);
    const plywood = plan.groups.find((group) => group.partIds.includes("ply"))!;
    expect(plywood.tally).toEqual([expect.objectContaining({ id: "plywood-18", count: 1 })]);
    const acrylic = plan.groups.find((group) => group.id === "row:acrylic-clear-2")!;
    expect(acrylic.tally).toEqual([expect.objectContaining({ id: "acrylic-clear-2", count: 1 })]);
    expect(acrylic.boards[0].pieces).toHaveLength(2);
  });
});

describe("packing strategies", () => {
  it("fits a tall piece beside a wide one when a horizontal-only split cannot", () => {
    // 800×500 leaves a 400×800 strip only if the cut runs the full height. A horizontal cut leaves that strip 500 tall.
    const glass: CuttingMaterial = {
      id: "glass-sheet",
      name: "Glass sheet",
      piece: "glass",
      unit: "board",
      priceCents: 1000,
      boardWidthMm: 1200,
      boardHeightMm: 800,
      thicknessMm: 6,
      wastePercent: 10,
    };
    const plan = buildCuttingPlan(
      [panel("wide", "Wide", 800, 500, "glass", 6), panel("tall", "Tall", 400, 800, "glass", 6), panel("foot", "Foot", 800, 300, "glass", 6)],
      [glass],
    );
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0].boards).toHaveLength(1);
    expect(plan.groups[0].boards[0].pieces).toHaveLength(3);
  });

  it("packs a hundred pieces across the strategies in well under a second", () => {
    const parts = Array.from({ length: 100 }, (_, index) => panel(`n${index}`, `Nest ${index}`, 300, 200, "mdf", 17));
    const start = performance.now();
    const plan = buildCuttingPlan(parts, defaultPriceBook().materials);
    expect(performance.now() - start).toBeLessThan(100);
    expect(plan.groups[0].boards.flatMap((board) => board.pieces)).toHaveLength(100);
  });
});
