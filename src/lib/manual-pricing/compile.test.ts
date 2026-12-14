import { describe, expect, it } from "vitest";
import { seedCatalog } from "@/lib/systems/catalog";
import { applyCosting, emptyCosting, readCosting, type ExtraLine } from "@/lib/systems/costing";
import { defaultPriceBook } from "@/lib/systems/materials";
import { createEmptyDesign } from "@/lib/systems/modular/patch";
import { produceDesign } from "@/lib/systems/modular/produce";
import { clientSections, emptyQuoteMeta } from "@/lib/systems/sections";
import {
  buildDeliverySpecs,
  buildManualItemSpecs,
  compileManualQuote,
  generatedPiecesForItem,
  ledMetersForItem,
  printAreaM2ForItem,
} from "./compile";
import {
  defaultThicknessForMaterial,
  resolveDefaultBoardId,
  thicknessesForMaterial,
} from "./materials-helper";
import { createBlankManualQuote, createManualItem, createManualQuote } from "./presets";
import {
  activeWizardStepsForItem,
  checklistProgress,
  createDefaultSideConfig,
  deriveHeaderStyle,
  ITEM_CHECKLIST_STEPS,
  readManualConfig,
  resolveHookItemId,
} from "./schema";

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

  it("compiles independent side/header materials, side plexi & lighting, guided hooks, out-of-Beirut delivery, and full quotation specs", () => {
    const config = createManualQuote("hook_stand");
    config.items[0] = {
      ...config.items[0],
      sideMaterial: "laminate",
      sideDieCut: "laser",
      sidePlexi: true,
      sideLighting: true,
      headerMaterial: "wood",
      headerKind: "flat_board",
      headerBranding: "letters_3d",
      lettersKind: "embossed_2d",
      lettersLit: true,
      ledHeader: true,
      hookCount: 24,
      hookStyle: "double",
      hookPolycarbonate: true,
      hookSizeCm: 15,
      hookItemId: resolveHookItemId("double", true, 15, "metal_perforated"),
      footrailMeters: 1.5,
    };
    config.deliveryZone = "out_of_beirut";
    config.deliveryCity = "Keserwan (Jounieh / Kaslik / Zouk)";
    config.deliveryCustomPriceCents = 14000;
    config.productionDays = 15;

    expect(deriveHeaderStyle(config.items[0])).toBe("shape_2d_lit");
    expect(config.items[0].hookItemId).toBe("hook-double-15-tag-perforated");

    const pieces = generatedPiecesForItem(config.items[0]);
    expect(pieces.some((p) => p.name === "Left & right sides" && p.material === "laminate")).toBe(true);
    expect(pieces.some((p) => p.name === "Side plexi panels" && p.material === "glass" && p.quantity === 2)).toBe(true);
    expect(pieces.some((p) => p.name === "Header panel" && p.material === "wood")).toBe(true);

    const result = compileManualQuote(config, book, createEmptyDesign(), emptyCosting());
    // Out of Beirut custom rate ($140) + 15 production days
    expect(result.costing.quote.productionDays).toBe(15);
    const transportLine = result.costing.extras.find((l) => l.description.includes("Out of Beirut"));
    expect(transportLine?.unitCents).toBe(14000);
    expect(transportLine?.description).toContain("Keserwan");

    // Detailed specs populated on Quotation sections and preserved through clientSections()
    const itemSpecs = buildManualItemSpecs(config.items[0], book);
    expect(itemSpecs.some((s) => s.includes("Hooks: 24 × double metal hooks, 15 cm (with polycarbonate price tag)"))).toBe(true);
    expect(itemSpecs.some((s) => s.includes("plexi panel") && s.includes("LED lighting"))).toBe(true);
    expect(itemSpecs.some((s) => s.includes("Stainless footrail (1.5 m, attached to stand)"))).toBe(true);

    const deliverySpecs = buildDeliverySpecs(config);
    expect(deliverySpecs.some((s) => s.includes("Out of Beirut") && s.includes("Keserwan"))).toBe(true);

    const costed = applyCosting(produceDesign(result.document, seedCatalog(), book).lines, result.costing);
    const sections = clientSections(result.document, costed.lines, 20, result.costing.quote, result.costing.sections);
    expect(sections[0].specs.length).toBeGreaterThanOrEqual(4);
    expect(sections[1].specs.some((s) => s.includes("Out of Beirut"))).toBe(true);
  });

  it("links thicknesses directly to Price Book materials and prices Metal & Acrylic bodies cleanly", () => {
    expect(thicknessesForMaterial("paint", book)).toEqual([3, 6, 8, 10, 12, 17, 30]);
    expect(thicknessesForMaterial("wood", book)).toEqual([5, 6, 9, 18]);
    expect(thicknessesForMaterial("laminate", book)).toEqual([18]);
    expect(defaultThicknessForMaterial("wood", book)).toBe(18);
    expect(defaultThicknessForMaterial("glass", book)).toBe(4);
    expect(resolveDefaultBoardId("glass", 4, book)).toBe("acrylic-clear-4");

    // Metal stand body prices via fab-steel with zero unpriced pieces
    const metalConfig = createManualQuote("display_stand");
    metalConfig.items[0] = {
      ...metalConfig.items[0],
      bodyMaterial: "metal",
      bodyMaterialId: undefined,
      bodyThicknessMm: 1.5,
      shelfMaterial: "metal",
      shelfThicknessMm: 1.5,
      backKind: "metal_perforated",
    };
    const metalResult = compileManualQuote(metalConfig, book, createEmptyDesign(), emptyCosting());
    expect(metalResult.unpriced).toHaveLength(0);
    expect(metalResult.costing.extras.some((l) => l.ref === "item:fab-steel" && l.quantity > 0)).toBe(true);
    // Critical regression check: thin metal (1.5 mm) must round-trip through readManualConfig without resetting to home!
    expect(readManualConfig(metalResult.costing.manual)?.items[0].bodyMaterial).toBe("metal");
    expect(readManualConfig(metalResult.costing.manual)?.items[0].shelfThicknessMm).toBe(1.5);

    // Acrylic stand body auto-resolves to acrylic-clear-4 and nests cleanly
    const acrylicConfig = createManualQuote("display_stand");
    acrylicConfig.items[0] = {
      ...acrylicConfig.items[0],
      bodyMaterial: "glass",
      bodyMaterialId: resolveDefaultBoardId("glass", 4, book),
      bodyThicknessMm: 4,
      shelfMaterial: "glass",
      shelfMaterialId: resolveDefaultBoardId("glass", 4, book),
      shelfThicknessMm: 4,
      backKind: "same_board",
    };
    const acrylicResult = compileManualQuote(acrylicConfig, book, createEmptyDesign(), emptyCosting());
    expect(acrylicResult.unpriced).toHaveLength(0);
    expect(acrylicResult.boards.some((b) => b.name.includes("Acrylic clear 4 mm"))).toBe(true);
    expect(readManualConfig(acrylicResult.costing.manual)?.items[0].bodyMaterial).toBe("glass");
  });

  it("respects side/header independent thicknesses and blocks hooks on MDF backs", () => {
    const config = createManualQuote("display_stand");
    config.items[0] = {
      ...config.items[0],
      backKind: "mdf_6",
      hookCount: 20, // should be ignored when back is MDF
      sideMaterial: "mdf",
      sideThicknessMm: 10,
      headerMaterial: "laminate",
      headerThicknessMm: 18,
    };
    const pieces = generatedPiecesForItem(config.items[0]);
    expect(pieces.some((p) => p.name === "Left & right sides" && p.thicknessMm === 10)).toBe(true);
    expect(pieces.some((p) => p.name === "Header panel" && p.thicknessMm === 18)).toBe(true);

    const result = compileManualQuote(config, book, createEmptyDesign(), emptyCosting());
    expect(result.costing.extras.some((l) => l.ref?.startsWith("item:hook-"))).toBe(false);
    expect(buildManualItemSpecs(config.items[0], book).some((s) => s.startsWith("Hooks:"))).toBe(false);
    expect(readManualConfig(result.costing.manual)).not.toBeNull();
  });

  it("caps side depth at overall stand depth, allows small sizes under 10 cm, and compiles footrail mounting & back material", () => {
    const config = createManualQuote("counter");
    config.items[0] = {
      ...config.items[0],
      widthCm: 8,
      depthCm: 5,
      heightCm: 9,
      sideDepthCm: 6, // larger than stand depth 5 -> must be capped to 5
      backKind: "same_board",
      backMaterial: "wood",
      backThicknessMm: 9,
      footrailMeters: 2,
      footrailMount: "detached",
    };

    expect(readManualConfig(config)).not.toBeNull();
    const pieces = generatedPiecesForItem(config.items[0]);
    const sides = pieces.find((p) => p.name === "Left & right sides");
    expect(sides?.widthCm).toBe(5);
    const back = pieces.find((p) => p.name === "Back panel");
    expect(back?.material).toBe("wood");
    expect(back?.thicknessMm).toBe(9);

    const result = compileManualQuote(config, book, createEmptyDesign(), emptyCosting());
    const specs = buildManualItemSpecs(config.items[0], book);
    expect(specs.some((s) => s.includes("floor-mounted / detached from stand"))).toBe(true);
    expect(specs.some((s) => s.includes("Plywood (9 mm)"))).toBe(true);
    // Detached footrail includes floor stanchion posts & extra floor flanges
    expect(result.costing.extras.some((l) => l.description.includes("floor stanchion"))).toBe(true);
  });

  it("hides Hooks step from active wizard steps unless back panel is perforated metal", () => {
    const mdfStand = createManualItem("display_stand");
    expect(activeWizardStepsForItem(mdfStand)).not.toContain("hooks");
    expect(activeWizardStepsForItem(mdfStand)).toHaveLength(8);

    const hookStand = createManualItem("hook_stand");
    expect(activeWizardStepsForItem(hookStand)).toContain("hooks");
    expect(activeWizardStepsForItem(hookStand)).toHaveLength(9);
  });

  it("starts createBlankManualQuote with zero pre-selected boards, print, or extras", () => {
    const blank = createBlankManualQuote("display_stand");
    const item = blank.items[0];
    expect(item.sideCount).toBe(0);
    expect(item.shelfCount).toBe(0);
    expect(item.backKind).toBe("none");
    expect(item.headerKind).toBe("none");
    expect(item.plinthKind).toBe("none");
    expect(item.printEnabled).toBe(false);
    expect(item.answeredSteps).toHaveLength(0);

    const compiled = compileManualQuote(blank, book, createEmptyDesign(), emptyCosting());
    expect(compiled.totalBoardCount).toBe(0);
    expect(compiled.totalPrintM2).toBe(0);
    expect(compiled.totalLedMeters).toBe(0);
  });

  it("compiles independently customized Left Side and Right Side panels accurately", () => {
    const config = createBlankManualQuote("display_stand");
    config.items[0] = {
      ...config.items[0],
      widthCm: 100,
      depthCm: 50,
      heightCm: 200,
      includeBody: true,
      bodyMaterial: "paint",
      bodyThicknessMm: 17,
      sidesSplit: true,
      sideCount: 2,
      leftSide: createDefaultSideConfig({
        enabled: true,
        dieCut: "cnc",
        branding: "print",
        plexi: true,
        lighting: true,
        depthCm: 45,
        heightCm: 180,
      }),
      rightSide: createDefaultSideConfig({
        enabled: true,
        material: "laminate",
        thicknessMm: 18,
        dieCut: "none",
        branding: "letters_3d",
        lettersKind: "flat_cut",
        lettersCount: 5,
        lettersStandoffs: true,
        plexi: false,
        lighting: false,
      }),
    };

    const pieces = generatedPiecesForItem(config.items[0]);
    const leftPiece = pieces.find((p) => p.name === "Left side");
    const rightPiece = pieces.find((p) => p.name === "Right side");
    expect(leftPiece).toMatchObject({ widthCm: 45, heightCm: 180, material: "paint", thicknessMm: 17, quantity: 1 });
    expect(rightPiece).toMatchObject({ widthCm: 50, heightCm: 200, material: "laminate", thicknessMm: 18, quantity: 1 });
    expect(pieces.some((p) => p.name === "Left side plexi panel")).toBe(true);
    expect(pieces.some((p) => p.name === "Right side plexi panel")).toBe(false);
    expect(pieces.some((p) => p.name === "Right side 3D flat-cut letters sheet")).toBe(true);

    // Print area comes only from Left side (0.45 * 1.80 = 0.81 m²)
    expect(printAreaM2ForItem(config.items[0])).toBeCloseTo(0.81, 2);
    // LED comes only from Left side lighting (1.80 * 2 = 3.6 m)
    expect(ledMetersForItem(config.items[0])).toBeCloseTo(3.6, 2);

    const compiled = compileManualQuote(config, book, createEmptyDesign(), emptyCosting());
    expect(compiled.costing.extras.some((l) => l.description.includes("right side 3D letters") && l.quantity === 10)).toBe(true);

    const specs = buildManualItemSpecs(config.items[0], book);
    expect(specs.some((s) => s.startsWith("Left side:") && s.includes("CNC die-cut") && s.includes("LED lighting"))).toBe(true);
    expect(specs.some((s) => s.startsWith("Right side:") && s.includes("3D letters") && s.includes("Melamine"))).toBe(true);
  });
});
