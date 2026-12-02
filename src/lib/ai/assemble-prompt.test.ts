import { describe, expect, it } from "vitest";
import { createEmptyDesign } from "../systems/modular/patch";
import type { DesignDocument, ScenePart } from "../systems/modular/schema";
import { assemblePrompt, assemblyBatchPlan, nextAssemblyBatch } from "./assemble-prompt";

function box(id: string, name: string, group?: string, x = 0, y = 0, z = 0): ScenePart {
  return { id, name, shape: "box", x, y, z, width: 500, height: 100, depth: 500, material: "mdf", ...(group ? { group } : {}) };
}

function bigBooth(): DesignDocument {
  const base = createEmptyDesign();
  const parts: ScenePart[] = [
    ...Array.from({ length: 12 }, (_, i) => box(`rc-${i}`, `Counter part ${i}`, "item-counter")),
    ...Array.from({ length: 10 }, (_, i) => box(`pl-${i}`, `Platform panel ${i}`, "item-platform")),
    ...Array.from({ length: 14 }, (_, i) => box(`wl-${i}`, `Back wall ${i}`, "item-back-wall")),
  ];
  return {
    ...base,
    parts,
    groups: {
      "item-counter": "Reception Counter",
      "item-platform": "Platform",
      "item-back-wall": "Back Wall",
    },
  };
}

describe("assemble-prompt batching", () => {
  it("keeps small stands (<= 25 pieces) single-shot", () => {
    const doc = { ...createEmptyDesign(), parts: [box("p1", "Shelf"), box("p2", "Side")] };
    expect(assemblyBatchPlan(doc).batched).toBe(false);
    expect(nextAssemblyBatch(doc, new Set())).toBeNull();
    expect(assemblePrompt(doc)).toContain("Call arrangeParts once with every piece.");
  });

  it("orders platform -> walls -> counters, splits >10 piece groups, and shows only one batch in <place-now>", () => {
    const doc = bigBooth();
    // 10 platform (1 batch) + 14 back wall (2 slices: 10 + 4) + 12 counter (2 slices: 10 + 2) = 5 batches
    expect(assemblyBatchPlan(doc)).toMatchObject({ batched: true, totalBatches: 5, movableCount: 36 });

    const first = nextAssemblyBatch(doc, new Set());
    expect(first?.title).toBe("Platform");
    expect(first?.parts).toHaveLength(10);
    expect(first?.remainingTitles).toEqual([
      "Back Wall (part 1 of 2)",
      "Back Wall (part 2 of 2)",
      "Reception Counter (part 1 of 2)",
      "Reception Counter (part 2 of 2)",
    ]);

    const prompt1 = assemblePrompt(doc, { placedIds: new Set() });
    expect(prompt1).toContain("pl-0");
    expect(prompt1).not.toContain("rc-0");
    expect(prompt1).not.toContain("wl-0");

    // Once Platform is placed, step 2 shows Back Wall (part 1 of 2, 10 pieces) and summarizes Platform bounds.
    const placed1 = new Set(first!.parts.map((p) => p.id));
    const prompt2 = assemblePrompt(doc, { placedIds: placed1 });
    expect(prompt2).toContain("<already-placed>");
    expect(prompt2).toContain("Platform (10 pieces)");
    expect(prompt2).toContain("wl-0");
    expect(prompt2).not.toContain("wl-10");
    expect(prompt2).not.toContain("rc-0");

    // When placing Back Wall (part 2 of 2), part 1's exact placed pieces are shown under Back Wall so part 2 snaps to them.
    const second = nextAssemblyBatch(doc, placed1);
    const placed2 = new Set([...placed1, ...second!.parts.map((p) => p.id)]);
    const prompt3 = assemblePrompt(doc, { placedIds: placed2 });
    expect(prompt3).toContain("wl-0");
    expect(prompt3).toContain("already placed at");
    expect(prompt3).toContain("wl-10");

    // Once all pieces are placed, enters final polish/inspect prompt.
    const allPlaced = new Set(doc.parts.map((p) => p.id));
    expect(nextAssemblyBatch(doc, allPlaced)).toBeNull();
    const finalPrompt = assemblePrompt(doc, { inspect: true, placedIds: allPlaced });
    expect(finalPrompt).toContain("All 36 pieces have been placed");
    expect(finalPrompt).toContain("Call inspect once");
  });
});
