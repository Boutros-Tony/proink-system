import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import { createEmptyDesign } from "../systems/modular/patch";
import type { DesignDocument, ScenePart } from "../systems/modular/schema";
import {
  assembleFollowUpPrompt,
  assemblePrompt,
  assemblyBatchPlan,
  buildAssemblySections,
  isAssembleFollowUp,
  masterLayoutPrompt,
  nextAssemblyBatch,
  sectionWorkerPrompt,
} from "./assemble-prompt";

function box(id: string, name: string, group?: string, x = 0, y = 0, z = 0): ScenePart {
  return { id, name, shape: "box", x, y, z, width: 500, height: 100, depth: 500, material: "mdf", ...(group ? { group } : {}) };
}

function bigBooth(): DesignDocument {
  const base = createEmptyDesign();
  const parts: ScenePart[] = [
    ...Array.from({ length: 12 }, (_, i) => box(`rc-${i}`, `Counter part ${i}`, "item-counter")),
    ...Array.from({ length: 10 }, (_, i) => box(`pl-${i}`, `Platform panel ${i}`, "item-platform")),
    ...Array.from({ length: 24 }, (_, i) => box(`wl-${i}`, `Back wall ${i}`, "item-back-wall")),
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

describe("assemble-prompt batching & parallel sections", () => {
  it("keeps small stands (<= 25 pieces) single-shot", () => {
    const doc = { ...createEmptyDesign(), parts: [box("p1", "Shelf"), box("p2", "Side")] };
    expect(assemblyBatchPlan(doc).batched).toBe(false);
    expect(nextAssemblyBatch(doc, new Set())).toBeNull();
    expect(assemblePrompt(doc)).toContain("Call arrangeParts once with every piece.");
  });

  it("orders platform -> walls -> counters, splits >20 piece groups, and caps already-placed lines", () => {
    const doc = bigBooth();
    // 10 platform (1 batch) + 24 back wall (2 slices: 20 + 4) + 12 counter (1 batch) = 4 batches
    expect(assemblyBatchPlan(doc)).toMatchObject({ batched: true, totalBatches: 4, movableCount: 46 });

    const first = nextAssemblyBatch(doc, new Set());
    expect(first?.title).toBe("Platform");
    expect(first?.parts).toHaveLength(10);
    expect(first?.remainingTitles).toEqual([
      "Back Wall (part 1 of 2)",
      "Back Wall (part 2 of 2)",
      "Reception Counter",
    ]);

    const prompt1 = assemblePrompt(doc, { placedIds: new Set() });
    expect(prompt1).toContain("pl-0");
    expect(prompt1).not.toContain("rc-0");
    expect(prompt1).not.toContain("wl-0");

    // Once Platform is placed, step 2 shows Back Wall (part 1 of 2, 20 pieces) and summarizes Platform bounds.
    const placed1 = new Set(first!.parts.map((p) => p.id));
    const prompt2 = assemblePrompt(doc, { placedIds: placed1 });
    expect(prompt2).toContain("<already-placed>");
    expect(prompt2).toContain("Platform (10 pieces)");
    expect(prompt2).toContain("wl-0");
    expect(prompt2).not.toContain("wl-20");

    // When placing Back Wall (part 2 of 2), part 1's 20 placed pieces are summarized compactly (last 12 anchors, not all 20).
    const second = nextAssemblyBatch(doc, placed1);
    const placed2 = new Set([...placed1, ...second!.parts.map((p) => p.id)]);
    const prompt3 = assemblePrompt(doc, { placedIds: placed2 });
    expect(prompt3).toContain("Back wall (×20)");
    expect(prompt3).toContain("Recent placed anchors (last 12):");
    expect(prompt3).toContain("wl-20");
    expect(prompt3).not.toContain("wl-0 ·");

    // Once all pieces are placed, enters final polish/inspect prompt.
    const allPlaced = new Set(doc.parts.map((p) => p.id));
    expect(nextAssemblyBatch(doc, allPlaced)).toBeNull();
    const finalPrompt = assemblePrompt(doc, { inspect: true, placedIds: allPlaced });
    expect(finalPrompt).toContain("All 46 pieces have been placed");
    expect(finalPrompt).toContain("Call inspect once");
  });

  it("auto-subclusters giant single-group booths into parallel sections for masterLayoutPrompt and sectionWorkerPrompt", () => {
    const base = createEmptyDesign();
    const parts: ScenePart[] = [
      ...Array.from({ length: 30 }, (_, i) => box(`wb-${i}`, `Wide bay shelf ${i + 1}`, "item-display")),
      ...Array.from({ length: 16 }, (_, i) => box(`ct-${i}`, `Center tower panel ${i + 1}`, "item-display")),
      ...Array.from({ length: 10 }, (_, i) => box(`ec-${i}`, `End-cap trim ${i + 1}`, "item-display")),
      box("logo-1", "Lit logo 1", "item-display"),
    ];
    const doc: DesignDocument = { ...base, parts, groups: { "item-display": "Display Stand" } };
    const sections = buildAssemblySections(doc);
    expect(sections.map((s) => s.title)).toEqual(["Wide bay", "Center tower", "End-cap", "Display Stand details"]);

    const master = masterLayoutPrompt(doc, sections);
    expect(master).toContain("assembleSections");
    expect(master).toContain('sectionId "wide-bay"');
    expect(master).toContain('sectionId "center-tower"');

    const zones = sections.map((section, idx) => ({
      sectionId: section.id,
      x: idx * 1000,
      y: 0,
      z: 0,
      width: 1000,
      height: 2400,
      depth: 900,
    }));
    const worker = sectionWorkerPrompt(doc, sections[0], zones[0], zones, {
      batchParts: sections[0].parts.slice(0, 20),
      batchIndex: 1,
      totalBatches: 2,
      placedInSection: [],
      placedIds: new Set(),
    });
    expect(worker).toContain("<your-zone>");
    expect(worker).toContain("Sub-batch 1 of 2");
    expect(worker).toContain("wb-0");
    expect(worker).not.toContain("wb-20");
    expect(worker).not.toContain("ct-0");
  });

  it("keeps single-unit stands up to 60 pieces single-shot to avoid blind-worker clashes", () => {
    const parts = Array.from({ length: 55 }, (_, i) => box(`p-${i}`, `Shelf part ${i + 1}`));
    const doc = { ...createEmptyDesign(), parts };
    expect(assemblyBatchPlan(doc)).toMatchObject({ batched: false, groupCount: 1, movableCount: 55 });
    expect(nextAssemblyBatch(doc, new Set())).toBeNull();
    expect(assemblePrompt(doc)).toContain("Call arrangeParts once with every piece.");

    // Above 60 pieces even a single-unit booth enters batched/parallel mode.
    const bigSingle = {
      ...createEmptyDesign(),
      parts: Array.from({ length: 65 }, (_, i) => box(`p-${i}`, `Panel ${i + 1}`)),
    };
    expect(assemblyBatchPlan(bigSingle)).toMatchObject({ batched: true, groupCount: 1, movableCount: 65 });
  });

  it("reuses deferred zones in masterLayoutPrompt without asking the model to re-plan", () => {
    const doc = bigBooth();
    const sections = buildAssemblySections(doc);
    const deferred = sections.map((section, idx) => ({
      sectionId: section.id,
      x: idx * 1000,
      y: 0,
      z: 0,
      width: 1000,
      height: 2000,
      depth: 800,
      note: `Zone ${idx + 1}`,
    }));
    const prompt = masterLayoutPrompt(doc, sections, { deferredZones: deferred });
    expect(prompt).toContain("<planned-zones>");
    expect(prompt).toContain("Do NOT re-plan them");
    expect(prompt).toContain(sections[0].id);
  });

  it("detects follow-up questions/tweaks on already-assembled stands vs fresh assemble requests", () => {
    const assembledDoc: DesignDocument = {
      ...createEmptyDesign(),
      assembled: true,
      parts: [box("header", "Header"), box("spine", "Center Spine")],
    };
    const unassembledDoc: DesignDocument = { ...assembledDoc, assembled: undefined };
    const userMsg = (text: string): UIMessage => ({ id: "u1", role: "user", parts: [{ type: "text", text }] });
    const assistantMsg = (): UIMessage => ({ id: "a1", role: "assistant", parts: [{ type: "text", text: "Assembled." }] });

    expect(isAssembleFollowUp(assembledDoc, [userMsg("why didn't you merge those pieces?")])).toBe(true);
    expect(isAssembleFollowUp(assembledDoc, [userMsg("move the header up 20 mm")])).toBe(true);
    expect(isAssembleFollowUp(assembledDoc, [userMsg("Assemble the stand from the priced pieces.")])).toBe(false);
    expect(isAssembleFollowUp(assembledDoc, [userMsg("reassemble from scratch")])).toBe(false);
    expect(isAssembleFollowUp(assembledDoc, [userMsg("continue")])).toBe(false);
    expect(isAssembleFollowUp(assembledDoc, [userMsg("Assemble"), assistantMsg()])).toBe(false);
    expect(isAssembleFollowUp(unassembledDoc, [userMsg("why didn't you merge those pieces?")])).toBe(false);

    const followUp = assembleFollowUpPrompt(assembledDoc, {
      check: { overlaps: [], floating: [] },
      focusIds: new Set(["header"]),
    });
    expect(followUp).toContain("<focused-pieces>");
    expect(followUp).toContain("header");
    expect(followUp).toContain("WITHOUT calling arrangeParts");
  });
});
