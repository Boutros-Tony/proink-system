import {
  manualItemConfigSchema,
  manualQuoteConfigSchema,
  newManualId,
  type ManualItemConfig,
  type ManualQuoteConfig,
  type StandPresetId,
} from "./schema";

export type StandPresetMeta = {
  id: StandPresetId;
  name: string;
  shortLabel: string;
  description: string;
  defaultSizeLabel: string;
  highlights: string[];
};

export const STAND_PRESETS: StandPresetMeta[] = [
  {
    id: "display_stand",
    name: "Wooden / MDF Display Stand",
    shortLabel: "MDF Stand",
    description: "Floor standing unit (FSU), retail gondola, or shelving stand with painted MDF, header, shelves, and branding.",
    defaultSizeLabel: "100 × 50 × 200 cm",
    highlights: ["Painted MDF 17 mm", "4 shelves + price strips", "Header & vinyl print"],
  },
  {
    id: "hook_stand",
    name: "Hook / Pharmacy Stand",
    shortLabel: "Hook Stand",
    description: "Display stand with perforated metal back, metal hooks for blister packs or accessories, and branded header.",
    defaultSizeLabel: "60 × 40 × 170 cm",
    highlights: ["Perforated metal back", "20 metal hooks", "Painted MDF + print"],
  },
  {
    id: "dressing",
    name: "Stand Dressing / Rebranding",
    shortLabel: "Dressing",
    description: "Dress an existing gondola or supermarket bay with header, side cladding, shelf strips, and vinyl wrapping.",
    defaultSizeLabel: "120 × 45 × 200 cm",
    highlights: ["Header + side panels", "Shelf strips", "High-res vinyl + lamination"],
  },
  {
    id: "counter",
    name: "Counter / Podium / Glorifier",
    shortLabel: "Counter",
    description: "Reception desk, promo counter, bar counter, or product glorifier with plinth, branding front, and storage.",
    defaultSizeLabel: "120 × 60 × 100 cm",
    highlights: ["Plinth / toe-kick", "Doors or drawers", "Optional footrail / plexi top"],
  },
  {
    id: "signage",
    name: "3D Letters / Header / Lightbox",
    shortLabel: "3D Signage",
    description: "Flat-cut 3D acrylic or MDF letters, 2D embossed layered logo, or backlit header lightbox with LEDs.",
    defaultSizeLabel: "150 × 15 × 40 cm",
    highlights: ["Acrylic / PVC / MDF letters", "Laser / CNC cutting", "Optional LED backlight"],
  },
  {
    id: "booth",
    name: "Exhibition Booth",
    shortLabel: "Booth",
    description: "Full booth build with raised floor elevation, back & side walls, branding, lighting, and optional TV.",
    defaultSizeLabel: "300 × 300 × 300 cm",
    highlights: ["Raised platform / carpet", "Walls + header", "Lighting & installation"],
  },
  {
    id: "custom",
    name: "Custom / Blank Job",
    shortLabel: "Custom",
    description: "Start clean and pick only the exact cut board pieces, 3D letters, prints, lighting, and labor you need.",
    defaultSizeLabel: "Custom sizes",
    highlights: ["Custom cut pieces", "Full Price Book access", "Flexible extras"],
  },
];

export function presetMeta(id: StandPresetId): StandPresetMeta {
  return STAND_PRESETS.find((preset) => preset.id === id) ?? STAND_PRESETS[0];
}

export function createManualItem(preset: StandPresetId, customName?: string): ManualItemConfig {
  const id = newManualId("item");
  const base = manualItemConfigSchema.parse({ id, name: customName ?? presetMeta(preset).name, preset });

  switch (preset) {
    case "display_stand":
      return {
        ...base,
        name: customName ?? "MDF Display Stand",
        widthCm: 100,
        depthCm: 50,
        heightCm: 200,
        includeBody: true,
        bodyMaterial: "paint",
        bodyThicknessMm: 17,
        sideCount: 2,
        sideBranding: "print",
        includeTop: true,
        includeBase: true,
        backKind: "mdf_6",
        backBranding: "none",
        plinthKind: "flush",
        plinthHeightCm: 10,
        frontBranding: "none",
        shelfCount: 4,
        shelfDepthCm: 45,
        shelfMaterial: "paint",
        shelfThicknessMm: 17,
        shelfEdge: "plexi_polycarbonate",
        headerKind: "flat_board",
        headerDepthCm: 2,
        headerHeightCm: 30,
        headerBranding: "print",
        printEnabled: true,
        printType: "vinyl_laminated",
        printFaces: { header: true, sides: true, back: false, front: false, shelves: false },
      };

    case "hook_stand":
      return {
        ...base,
        name: customName ?? "Hook Display Stand",
        widthCm: 60,
        depthCm: 40,
        heightCm: 170,
        includeBody: true,
        bodyMaterial: "paint",
        bodyThicknessMm: 17,
        sideCount: 2,
        sideBranding: "print",
        includeTop: true,
        includeBase: true,
        backKind: "metal_perforated",
        backBranding: "none",
        plinthKind: "flush",
        plinthHeightCm: 10,
        frontBranding: "print",
        shelfCount: 0,
        shelfDepthCm: 35,
        shelfEdge: "none",
        hookCount: 20,
        hookItemId: "hook-single-20-perforated",
        headerKind: "flat_board",
        headerDepthCm: 2,
        headerHeightCm: 25,
        headerBranding: "print",
        printEnabled: true,
        printType: "vinyl_laminated",
        printFaces: { header: true, sides: true, back: false, front: true, shelves: false },
      };

    case "dressing":
      return {
        ...base,
        name: customName ?? "Stand Dressing",
        widthCm: 120,
        depthCm: 45,
        heightCm: 200,
        includeBody: false,
        bodyMaterial: "paint",
        bodyThicknessMm: 10,
        sideCount: 2,
        sideBranding: "print",
        includeTop: false,
        includeBase: false,
        backKind: "none",
        backBranding: "none",
        plinthKind: "none",
        plinthHeightCm: 0,
        frontBranding: "none",
        shelfCount: 5,
        shelfDepthCm: 40,
        shelfEdge: "printed_plexi_strip",
        headerKind: "flat_board",
        headerDepthCm: 2,
        headerHeightCm: 30,
        headerBranding: "print",
        printEnabled: true,
        printType: "vinyl_laminated",
        printFaces: { header: true, sides: true, back: false, front: false, shelves: true },
      };

    case "counter":
      return {
        ...base,
        name: customName ?? "Reception Counter",
        widthCm: 120,
        depthCm: 60,
        heightCm: 100,
        includeBody: true,
        bodyMaterial: "paint",
        bodyThicknessMm: 17,
        sideCount: 2,
        sideBranding: "none",
        includeTop: true,
        includeBase: true,
        backKind: "same_board",
        backBranding: "none",
        plinthKind: "setback",
        plinthHeightCm: 10,
        frontBranding: "print",
        shelfCount: 1,
        shelfDepthCm: 50,
        shelfEdge: "none",
        doorCount: 2,
        doorLatch: "push_chinese",
        headerKind: "none",
        headerDepthCm: 15,
        headerHeightCm: 20,
        headerBranding: "none",
        printEnabled: true,
        printType: "vinyl_laminated",
        printFaces: { header: false, sides: false, back: false, front: true, shelves: false },
      };

    case "signage":
      return {
        ...base,
        name: customName ?? "3D Logo & Header Sign",
        widthCm: 150,
        depthCm: 15,
        heightCm: 40,
        includeBody: false,
        bodyMaterial: "paint",
        bodyThicknessMm: 17,
        sideCount: 0,
        sideBranding: "none",
        includeTop: false,
        includeBase: false,
        backKind: "none",
        backBranding: "none",
        plinthKind: "none",
        plinthHeightCm: 0,
        frontBranding: "none",
        shelfCount: 0,
        shelfEdge: "none",
        headerKind: "flat_board",
        headerDepthCm: 15,
        headerHeightCm: 40,
        headerBranding: "letters_3d",
        lettersKind: "embossed_2d",
        lettersMaterialId: "acrylic-opal-4",
        lettersWidthCm: 100,
        lettersHeightCm: 25,
        lettersCount: 8,
        lettersLit: true,
        lettersStandoffs: false,
        printEnabled: false,
        printFaces: { header: false, sides: false, back: false, front: false, shelves: false },
        ledHeader: true,
        ledProfileKind: "none",
      };

    case "booth":
      return {
        ...base,
        name: customName ?? "Exhibition Booth",
        widthCm: 300,
        depthCm: 300,
        heightCm: 300,
        includeBody: true,
        bodyMaterial: "paint",
        bodyThicknessMm: 17,
        sideCount: 2,
        sideBranding: "none",
        includeTop: false,
        includeBase: false,
        backKind: "same_board",
        backBranding: "print",
        plinthKind: "none",
        plinthHeightCm: 0,
        frontBranding: "none",
        shelfCount: 0,
        shelfEdge: "none",
        headerKind: "flat_board",
        headerDepthCm: 2,
        headerHeightCm: 40,
        headerBranding: "print",
        printEnabled: true,
        printType: "vinyl_laminated",
        printFaces: { header: true, sides: false, back: true, front: false, shelves: false },
        floorEnabled: true,
        floorKind: "raised_platform",
        floorElevationCm: 10,
        spotlightCount: 4,
        powerStripCount: 2,
      };

    case "custom":
      return {
        ...base,
        name: customName ?? "Custom Stand",
        widthCm: 100,
        depthCm: 50,
        heightCm: 180,
        includeBody: false,
        sideCount: 0,
        sideBranding: "none",
        includeTop: false,
        includeBase: false,
        backKind: "none",
        backBranding: "none",
        plinthKind: "none",
        plinthHeightCm: 0,
        frontBranding: "none",
        shelfCount: 0,
        shelfEdge: "none",
        headerKind: "none",
        headerBranding: "none",
        printEnabled: false,
        printFaces: { header: false, sides: false, back: false, front: false, shelves: false },
      };
  }
}

export function createManualQuote(preset: StandPresetId): ManualQuoteConfig {
  const item = createManualItem(preset);
  const isBooth = preset === "booth";
  const isSignage = preset === "signage";
  const isDressing = preset === "dressing";
  return manualQuoteConfigSchema.parse({
    version: 1,
    items: [item],
    hardwarePack: preset === "custom" ? "none" : isSignage ? "light" : isBooth ? "heavy" : "standard",
    laborAuto: true,
    wrappingRolls: isSignage || isDressing ? 0 : 1,
    bubbleWrapRolls: isSignage ? 1 : 0,
    packagingSets: isBooth ? 2 : 0,
    siteVisitCount: isDressing || isBooth ? 1 : 0,
    transportTrips: isBooth ? 2 : 1,
    installHours: isBooth ? 12 : isDressing || isSignage ? 2 : 0,
    dismantleHours: isBooth ? 6 : 0,
    electricianHours: isBooth ? 4 : 0,
  });
}

/**
 * Zero-default item factory for the interactive Decision Deck UI.
 * Nothing optional (sides, back, header, shelves, plinth, print, lighting, extras)
 * is pre-selected so the designer must consciously decide every spec.
 */
export function createBlankManualItem(preset: StandPresetId, customName?: string): ManualItemConfig {
  const id = newManualId("item");
  const meta = presetMeta(preset);
  return manualItemConfigSchema.parse({
    id,
    name: customName ?? meta.shortLabel,
    preset,
    quantity: 1,
    widthCm: 100,
    depthCm: 50,
    heightCm: 200,
    includeBody: false,
    bodyMaterial: "paint",
    bodyThicknessMm: 17,
    sideCount: 0,
    sideBranding: "none",
    includeTop: false,
    includeBase: false,
    backKind: "none",
    backBranding: "none",
    plinthKind: "none",
    plinthHeightCm: 0,
    frontBranding: "none",
    shelfCount: 0,
    shelfDepthCm: 45,
    shelfEdge: "none",
    hookCount: 0,
    headerKind: "none",
    headerDepthCm: 15,
    headerHeightCm: 30,
    headerBranding: "none",
    lettersKind: "none",
    printEnabled: false,
    printFaces: { header: false, sides: false, back: false, front: false, shelves: false },
    answeredSteps: [],
  });
}

export function createBlankManualQuote(preset: StandPresetId): ManualQuoteConfig {
  return manualQuoteConfigSchema.parse({
    version: 1,
    items: [createBlankManualItem(preset)],
    hardwarePack: "none",
    laborAuto: true,
    wrappingRolls: 0,
    bubbleWrapRolls: 0,
    packagingSets: 0,
    siteVisitCount: 0,
    transportTrips: 1,
    productionDays: 15,
    installHours: 0,
    dismantleHours: 0,
    electricianHours: 0,
    deliveryConfirmed: false,
  });
}
