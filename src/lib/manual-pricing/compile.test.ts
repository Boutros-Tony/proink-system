import { describe, expect, it } from "vitest";
import { seedCatalog } from "@/lib/systems/catalog";
import { applyCosting, emptyCosting, readCosting, type ExtraLine } from "@/lib/systems/costing";
import { defaultPriceBook } from "@/lib/systems/materials";
import { createEmptyDesign } from "@/lib/systems/modular/patch";
import { produceDesign } from "@/lib/systems/modular/produce";
import { clientSections, emptyQuoteMeta } from "@/lib/systems/sections";
import { compileManualQuote, generatedPiecesForItem, ledMetersForItem, printAreaM2ForItem } from "./compile";
import { createManualItem, createManualQuote } from "./presets";
import { checklistProgress, ITEM_CHECKLIST_STEPS, readManualConfig } from "./schema";

describe("manual stand pricer compiler", () => {
  const book = defaultPriceBook();

  it("prices a standard MDF display stand with boards, finishing, shelf pockets, print, labor, and transport", () => {
    const config = createManualQuote("display_stand");
    const result = compileManualQuote(config, book, createEmptyDesign(), emptyCosting());

    expect(result.boards.length).toBeGreaterThan(0);
    expect(result.totalBoardCount).toBeGreaterThan(0);
    expect(result.totalPrintM2).toBeGreaterThan(0);

    // Must include MDF boards, primer/paint (from painted MDF), plexi/polycarbonate shelf strips, print + lamination, labor, transport
    const extras = result.costing.extras;
    expect(extras.some((line) => line.id.startsWith("cut-") && line.ref?.startsWith("material:mdf"))).toBe(true);
    expect(extras.some((line) => line.ref === "item:fin-paint")).toBe(true);
    expect(extras.some((line) => line.ref === "item:gfx-print")).toBe(true);
    expect(extras.some((line) => line.ref === "item:gfx-lamination")).toBe(true);
    expect(extras.some((line) => line.ref === "item:lab-workshop")).toBe(true);
    expect(extras.some((line) => line.ref === "item:log-transport")).toBe(true);

    // Must produce valid client quotation rows (Item A + Installation and transport)
    const costed = applyCosting(produceDesign(result.document, seedCatalog(), book).lines, result.costing);
    const sections = clientSections(result.document, costed.lines, 20, emptyQuoteMeta());
    expect(sections.length).toBe(2);
    expect(sections[0].jobWide).toBe(false);
    expect(sections[0].sellCents).toBeGreaterThan(0);
    expect(sections[1].jobWide).toBe(true);

    // Persisted manual config round-trips cleanly through readCosting -> readManualConfig
    const reparsed = readCosting(JSON.parse(JSON.stringify(result.costing)));
    expect(readManualConfig(reparsed.manual)?.items[0].preset).toBe("display_stand");
  });

  it("prices a hook / pharmacy stand with perforated metal back and hooks", () => {
    const config = createManualQuote("hook_stand");
    const result = compileManualQuote(config, book, createEmptyDesign(), emptyCosting());

    expect(result.costing.extras.some((line) => line.description.toLowerCase().includes("perforated metal"))).toBe(true);
    const hooks = result.costing.extras.find((line) => line.ref === "item:hook-single-20-perforated");
    expect(hooks?.quantity).toBe(20);
  });

  it("auto-sizes LED strip rolls, aluminium profiles, and LED power supply + cable", () => {
    const config = createManualQuote("display_stand");
    config.items[0] = {
      ...config.items[0],
      widthCm: 120,
      shelfCount: 5,
      ledUnderShelves: true,
      ledHeader: true,
      ledProfileKind: "surface",
    };

    const meters = ledMetersForItem(config.items[0]);
    // 5 shelves * 1.2m = 6m + header 2*1.2m = 2.4m => 8.4m
    expect(meters).toBeCloseTo(8.4, 2);

    const result = compileManualQuote(config, book, createEmptyDesign(), emptyCosting());
    const ledLine = result.costing.extras.find((line) => line.ref === "item:led-strip-8mm-5m");
    expect(ledLine?.quantity).toBe(2); // 8.4m -> 2 rolls of 5m
    expect(result.costing.extras.some((line) => line.ref === "item:led-profile-surface" && line.quantity === 9)).toBe(true);
    // 8.4m * 12W * 1.25 = 126W -> 150W driver
    expect(result.costing.extras.some((line) => line.ref === "item:led-driver-150")).toBe(true);
    expect(result.costing.extras.some((line) => line.ref === "item:cable-bell-2x0-5")).toBe(true);
  });

  it("prices 2D embossed and built-up 3D letters with laser/CNC and standoffs", () => {
    const config = createManualQuote("signage");
    config.items[0] = {
      ...config.items[0],
      lettersKind: "embossed_2d",
      lettersMaterialId: "acrylic-opal-8",
      lettersWidthCm: 100,
      lettersHeightCm: 30,
      lettersCount: 6,
      lettersLit: true,
      lettersStandoffs: true,
    };
    const pieces = generatedPiecesForItem(config.items[0]);
    expect(pieces.some((p) => p.name.includes("2D embossed backing"))).toBe(true);
    expect(pieces.some((p) => p.materialId === "acrylic-opal-8")).toBe(true);

    const result = compileManualQuote(config, book, createEmptyDesign(), emptyCosting());
    expect(result.costing.extras.some((line) => line.ref === "item:hw-standoffs" && line.quantity === 12)).toBe(true);
    expect(result.costing.extras.some((line) => line.description === "Laser cutting")).toBe(true);
    expect(result.costing.extras.some((line) => line.description === "CNC router cutting")).toBe(true);
  });

  it("nests boards across stand quantity multipliers and splits multi-item quotes cleanly", () => {
    const config = createManualQuote("display_stand");
    config.items[0] = { ...config.items[0], quantity: 3 };
    const counter = createManualItem("counter", "Promo Counter");
    config.items.push(counter);

    const result = compileManualQuote(config, book, createEmptyDesign(), emptyCosting());
    const costed = applyCosting(produceDesign(result.document, seedCatalog(), book).lines, result.costing);
    const sections = clientSections(result.document, costed.lines, 20, emptyQuoteMeta());

    // Item A (MDF Display Stand ×3) + Item B (Promo Counter) + Installation and transport
    expect(sections.filter((row) => !row.jobWide)).toHaveLength(2);
    expect(sections[0].title).toContain("×3");
    expect(sections[1].title).toBe("Promo Counter");
    expect(sections.every((row) => row.sellCents > 0)).toBe(true);
  });

  it("preserves user-added custom lines and edited quotation prices on recalculation", () => {
    const customLine: ExtraLine = {
      id: "user-custom-1",
      description: "Special brass logo emblem",
      group: "graphics",
      quantity: 1,
      unit: "each",
      unitCents: 12000,
      source: "manual",
    };
    const baseCosting = { ...emptyCosting(), extras: [customLine] };
    const config = createManualQuote("counter");
    const first = compileManualQuote(config, book, createEmptyDesign(), baseCosting);
    expect(first.costing.extras.some((line) => line.id === "user-custom-1")).toBe(true);

    // Recalculate after adding a TV + footrail
    config.items[0] = { ...config.items[0], tvCount: 1, footrailMeters: 2 };
    const second = compileManualQuote(config, book, first.document, first.costing);
    expect(second.costing.extras.some((line) => line.id === "user-custom-1")).toBe(true);
    expect(second.costing.extras.some((line) => line.ref === "item:av-tv")).toBe(true);
    expect(second.costing.extras.some((line) => line.ref === "item:av-tv-mount")).toBe(true);
    expect(second.costing.extras.some((line) => line.ref === "item:hw-foot-rail-tube" && line.quantity === 2)).toBe(true);
  });

  it("calculates print m² accurately from selected faces in cm", () => {
    const item = createManualItem("display_stand");
    item.widthCm = 100;
    item.depthCm = 50;
    item.heightCm = 200;
    item.headerHeightCm = 30;
    item.printEnabled = true;
    item.printFaces = { header: true, sides: true, back: false, front: false, shelves: false };
    item.printExtraM2 = 0.5;
    // Header: 1.0 * 0.3 = 0.3, Sides: 2 * 0.5 * 2.0 = 2.0, Extra: 0.5 => 2.8 m²
    expect(printAreaM2ForItem(item)).toBe(2.8);
  });

  it("supports custom side D×H and header W×D×H with per-part print + 3D letters", () => {
    const config = createManualQuote("display_stand");
    config.items[0] = {
      ...config.items[0],
      widthCm: 100,
      depthCm: 50,
      heightCm: 200,
      sideCount: 2,
      sideDepthCm: 40,
      sideHeightCm: 160,
      sideBranding: "both",
      sideLettersKind: "built_up",
      sideLettersWidthCm: 35,
      sideLettersHeightCm: 15,
      sideLettersCount: 4,
      sideLettersLit: true,
      sideLettersStandoffs: true,
      headerKind: "flat_board",
      headerWidthCm: 110,
      headerDepthCm: 15,
      headerHeightCm: 35,
      headerBranding: "both",
      lettersKind: "flat_cut",
      lettersMaterialId: "acrylic-opal-4",
      lettersWidthCm: 80,
      lettersHeightCm: 20,
      lettersCount: 6,
      lettersLit: false,
      lettersStandoffs: true,
    };

    const pieces = generatedPiecesForItem(config.items[0]);
    expect(pieces.some((p) => p.name === "Left & right sides" && p.widthCm === 40 && p.heightCm === 160)).toBe(true);
    expect(pieces.some((p) => p.name === "Header panel" && p.widthCm === 110 && p.heightCm === 35)).toBe(true);
    // Boxed header (D=15cm >= 5cm) adds return strips
    expect(pieces.some((p) => p.name === "Header top & bottom returns" && p.widthCm === 110 && p.heightCm === 15)).toBe(true);
    expect(pieces.some((p) => p.name === "Header side returns" && p.widthCm === 15 && p.heightCm === 35)).toBe(true);
    expect(pieces.some((p) => p.name === "Header 3D flat-cut letters sheet")).toBe(true);

    // Print area: header (1.1 * 0.35 = 0.385) + 2 sides (2 * 0.4 * 1.6 = 1.28) = 1.67 m²
    expect(printAreaM2ForItem(config.items[0])).toBe(1.67);

    const result = compileManualQuote(config, book, createEmptyDesign(), emptyCosting());
    // Side built-up 3D letters: 4 letters * 2 sides = 8
    expect(result.costing.extras.some((l) => l.description.includes("Side built-up 3D lit letters") && l.quantity === 8)).toBe(true);
    // Side standoffs: 4 * 2 * 2 sides = 16
    expect(result.costing.extras.some((l) => l.description.includes("side 3D letters") && l.quantity === 16)).toBe(true);
    // Side lit letters add LED strip meters
    expect(ledMetersForItem(config.items[0])).toBeGreaterThan(0);
  });

  it("tracks guided checklist completion across all steps and multiple items", () => {
    const config = createManualQuote("display_stand");
    const initial = checklistProgress(config, config.items[0]);
    expect(initial.doneCount).toBe(0);
    expect(initial.totalCount).toBe(9);
    expect(initial.allItemsDone).toBe(false);
    expect(initial.nextPending).toBe("basics");

    // Confirm all item steps + delivery
    config.items[0] = { ...config.items[0], answeredSteps: [...ITEM_CHECKLIST_STEPS] };
    config.deliveryConfirmed = true;
    const done = checklistProgress(config, config.items[0]);
    expect(done.doneCount).toBe(9);
    expect(done.allItemsDone).toBe(true);
    expect(done.nextPending).toBeNull();

    // Adding a second unconfirmed item drops allItemsDone back to false
    config.items.push(createManualItem("hook_stand"));
    const withSecond = checklistProgress(config, config.items[0]);
    expect(withSecond.allItemsDone).toBe(false);
  });
});
