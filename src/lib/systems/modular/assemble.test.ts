import { describe, expect, it } from "vitest";
import { defaultPriceBook } from "../materials";
import { seedCatalog } from "../catalog";
import { arrangeParts, checkAssembly } from "./assemble";
import { partBounds } from "./geometry";
import { placeElements } from "./elements";
import { createEmptyDesign } from "./patch";
import { produceDesign } from "./produce";

function display() {
  return placeElements(createEmptyDesign(), [
    { name: "Side", width: 488, height: 1600, depth: 18, material: "paint", quantity: 2 },
    { name: "Back", width: 500, height: 1600, depth: 18, material: "paint" },
    { name: "Shelf", width: 464, height: 488, depth: 18, material: "paint", quantity: 2 },
  ]).document;
}

describe("assembly", () => {
  it("turns a shelf flat without changing what the job costs", () => {
    const document = display();
    const before = produceDesign(document, seedCatalog(), defaultPriceBook()).materials;
    const arranged = arrangeParts(document, [
      { id: "side-1", x: 0, y: 0, z: 0, width: 18, height: 1600, depth: 488 },
      { id: "side-2", x: 482, y: 0, z: 0, width: 18, height: 1600, depth: 488 },
      { id: "back", x: 0, y: 0, z: 0, width: 500, height: 1600, depth: 18 },
      { id: "shelf-1", x: 18, y: 400, z: 18, width: 464, height: 18, depth: 488 },
      { id: "shelf-2", x: 18, y: 900, z: 18, width: 464, height: 18, depth: 488 },
    ]);
    expect(arranged.rejected).toEqual([]);
    expect(arranged.placed).toHaveLength(5);
    expect(arranged.document.assembled).toBe(true);
    const shelf = arranged.document.parts.find((part) => part.id === "shelf-1")!;
    expect([shelf.width, shelf.height, shelf.depth]).toEqual([464, 18, 488]);
    const after = produceDesign(arranged.document, seedCatalog(), defaultPriceBook()).materials;
    expect(after.map((usage) => [usage.quantity, usage.totalCents])).toEqual(before.map((usage) => [usage.quantity, usage.totalCents]));
  });

  it("refuses a resized piece and leaves it where it was", () => {
    const document = display();
    const shelf = document.parts.find((part) => part.id === "shelf-1")!;
    const arranged = arrangeParts(document, [{ id: "shelf-1", x: 18, y: 400, z: 18, width: 500, height: 18, depth: 488 }]);
    expect(arranged.placed).toEqual([]);
    expect(arranged.rejected[0]?.reason).toContain("sizes changed");
    expect(arranged.document.parts.find((part) => part.id === "shelf-1")).toEqual(shelf);
    expect(arranged.document.assembled).toBeUndefined();
  });

  it("reports pieces that pass through each other or float", () => {
    const document = display();
    const arranged = arrangeParts(document, [
      { id: "side-1", x: 0, y: 0, z: 0, width: 18, height: 1600, depth: 488 },
      { id: "back", x: 0, y: 0, z: 0, width: 500, height: 1600, depth: 18 },
      { id: "shelf-1", x: 0, y: 400, z: 0, width: 464, height: 18, depth: 488 },
      { id: "shelf-2", x: 2000, y: 900, z: 2000, width: 464, height: 18, depth: 488 },
    ]);
    const check = checkAssembly(arranged.document.parts);
    expect(check.overlaps.some((line) => line.includes("shelf-1") && line.includes("side-1"))).toBe(true);
    expect(check.floating.some((line) => line.includes("shelf-2"))).toBe(true);
  });

  it("counts pieces that meet face to face as touching, not clashing", () => {
    const document = display();
    const arranged = arrangeParts(document, [
      { id: "back", x: 0, y: 0, z: 0, width: 500, height: 1600, depth: 18 },
      { id: "side-1", x: 0, y: 0, z: 18, width: 18, height: 1600, depth: 488 },
      { id: "side-2", x: 482, y: 0, z: 18, width: 18, height: 1600, depth: 488 },
      { id: "shelf-1", x: 18, y: 400, z: 18, width: 464, height: 18, depth: 488 },
      { id: "shelf-2", x: 18, y: 900, z: 18, width: 464, height: 18, depth: 488 },
    ]);
    expect(arranged.rejected).toEqual([]);
    expect(checkAssembly(arranged.document.parts)).toEqual({ overlaps: [], floating: [] });
  });

  it("marks a job unassembled again when new pieces arrive", () => {
    const arranged = arrangeParts(display(), [{ id: "back", x: 0, y: 0, z: 0, width: 500, height: 1600, depth: 18 }]);
    expect(arranged.document.assembled).toBe(true);
    const more = placeElements(arranged.document, [{ name: "Header", width: 500, height: 200, depth: 18, material: "paint" }]);
    expect(more.document.assembled).toBeUndefined();
  });

  it("clamps rotated pieces by their actual rotated bounds instead of corrupting negative unrotated corners", () => {
    const base = placeElements(createEmptyDesign(), [
      { name: "Shaped side", width: 799, height: 1297, depth: 10, material: "paint", outline: [[0, 0], [799, 0], [799, 1297], [0, 1200]] },
    ]).document;
    // Center at X = 5 (-394.5 + 399.5), Z = 505 (500 + 5), rotated 90° -> actual bounds X = 0..10, Z = 105.5..904.5.
    const arranged = arrangeParts(base, [
      { id: "shaped-side", x: -394.5, y: 0, z: 500, width: 799, height: 1297, depth: 10, rotation: 90 },
    ]);
    const placed = arranged.document.parts[0];
    const bounds = partBounds(placed);
    expect(bounds.minX).toBeCloseTo(0, 1);
    expect(bounds.maxX).toBeCloseTo(10, 1);
    expect(bounds.minY).toBeCloseTo(0, 1);

    // If rotated bounds would go past X < 0, only shift enough to bring minX back to 0.
    const pushed = arrangeParts(base, [
      { id: "shaped-side", x: -450, y: 0, z: 500, width: 799, height: 1297, depth: 10, rotation: 90 },
    ]);
    const pushedBounds = partBounds(pushed.document.parts[0]);
    expect(pushedBounds.minX).toBeCloseTo(0, 1);
    expect(pushedBounds.maxX).toBeCloseTo(10, 1);
  });

  it("moves a front outline cleanly onto the side face when width and depth are swapped upright", () => {
    const outline: [number, number][] = [[0, 0], [799, 0], [799, 1297], [0, 1200]];
    const base = placeElements(createEmptyDesign(), [
      { name: "Shaped side", width: 799, height: 1297, depth: 10, material: "paint", outline },
    ]).document;
    const arranged = arrangeParts(base, [
      { id: "shaped-side", x: 0, y: 0, z: 100, width: 10, height: 1297, depth: 799 },
    ]);
    const placed = arranged.document.parts[0];
    expect(placed.face).toBe("side");
    expect(placed.outline).toEqual(outline);
    expect([placed.width, placed.height, placed.depth]).toEqual([10, 1297, 799]);
    expect(partBounds(placed)).toEqual({ minX: 0, maxX: 10, minY: 0, maxY: 1297, minZ: 100, maxZ: 899 });
  });
});
