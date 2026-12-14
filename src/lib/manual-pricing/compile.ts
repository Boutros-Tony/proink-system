import { priceBoardPieces, type BoardPieceInput, type PricedBoard } from "@/lib/ai/price-boards";
import { seedCatalog } from "@/lib/systems/catalog";
import {
  applyCosting,
  replaceCutExtras,
  replaceManualExtras,
  type Costing,
  type ExtraLine,
} from "@/lib/systems/costing";
import { applyPriceBook, type PriceBook } from "@/lib/systems/materials";
import { resolveItemId } from "@/lib/systems/modular/elements";
import { produceDesign } from "@/lib/systems/modular/produce";
import type { DesignDocument, PartMaterial } from "@/lib/systems/modular/schema";
import { clientSections } from "@/lib/systems/sections";
import type { QuoteGroup } from "@/lib/systems/types";
import { boardsForMainMaterial, resolveDefaultBoardId } from "./materials-helper";
import { deriveHeaderStyle, type ManualItemConfig, type ManualQuoteConfig, type ManualSideConfig } from "./schema";

export type GeneratedPiecePreview = {
  name: string;
  widthCm: number;
  heightCm: number;
  thicknessMm: number;
  material: PartMaterial;
  materialId?: string;
  quantity: number;
  custom?: boolean;
};

export type SuggestedLabor = {
  workshopHours: number;
  paintHours: number;
  cncHours: number;
  laserHours: number;
  artworkHours: number;
};

export type ManualCompileResult = {
  document: DesignDocument;
  costing: Costing;
  boards: PricedBoard[];
  sparse: { board: string; usedPercent: number; pieces: string[] }[];
  unpriced: { name: string; reason: string }[];
  warnings: string[];
  suggestedLabor: SuggestedLabor;
  totalPrintM2: number;
  totalLedMeters: number;
  totalBoardCount: number;
};

const round2 = (value: number) => Math.round(value * 100) / 100;
const roundHalf = (value: number) => Math.round(value * 2) / 2;

function cmToMm(cm: number) {
  return Math.max(10, Math.round(cm * 10));
}

function itemKeySlug(item: ManualItemConfig, index: number) {
  const slug = item.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
  return slug ? `item-${slug}-${index + 1}` : `item-${index + 1}`;
}

/** Resolve effective 3D letters kind for the header (supports per-part branding & legacy configs). */
export function effectiveHeaderLettersKind(item: ManualItemConfig): ManualItemConfig["lettersKind"] {
  if (item.headerKind !== "none" && (item.headerBranding === "letters_3d" || item.headerBranding === "both")) {
    return item.lettersKind === "none" ? "flat_cut" : item.lettersKind;
  }
  if (item.headerKind === "none" && item.lettersKind !== "none") {
    return item.lettersKind;
  }
  return "none";
}

/** Resolve effective 3D letters kind for the side panels (legacy shared sides). */
export function effectiveSideLettersKind(item: ManualItemConfig): ManualItemConfig["lettersKind"] {
  if (item.sideCount <= 0) return "none";
  if (item.sideBranding === "letters_3d" || item.sideBranding === "both") {
    return item.sideLettersKind === "none" ? "flat_cut" : item.sideLettersKind;
  }
  return "none";
}

export function effectiveLettersKindForSide(side: ManualSideConfig): ManualItemConfig["lettersKind"] {
  if (!side.enabled) return "none";
  if (side.branding === "letters_3d" || side.branding === "both") {
    return side.lettersKind === "none" ? "flat_cut" : side.lettersKind;
  }
  return "none";
}

export type ResolvedSideEntry = {
  key: "left" | "right" | "shared";
  label: string;
  quantity: number;
  spec: ManualSideConfig;
};

/**
 * Returns the active side panel configurations for an item.
 * When `item.sidesSplit` is true, returns separate Left / Right entries;
 * otherwise returns a single shared entry matching legacy behavior bit-for-bit.
 */
export function resolvedActiveSides(item: ManualItemConfig): ResolvedSideEntry[] {
  if (item.sidesSplit && (item.leftSide || item.rightSide)) {
    const entries: ResolvedSideEntry[] = [];
    if (item.leftSide?.enabled) {
      entries.push({ key: "left", label: "Left side", quantity: 1, spec: item.leftSide });
    }
    if (item.rightSide?.enabled) {
      entries.push({ key: "right", label: "Right side", quantity: 1, spec: item.rightSide });
    }
    return entries;
  }
  if (item.sideCount <= 0) return [];
  return [
    {
      key: "shared",
      label: item.sideCount === 2 ? "Left & right sides" : "Side panel",
      quantity: item.sideCount,
      spec: {
        enabled: true,
        material: item.sideMaterial,
        materialId: item.sideMaterialId,
        thicknessMm: item.sideThicknessMm,
        depthCm: item.sideDepthCm,
        heightCm: item.sideHeightCm,
        dieCut: item.sideDieCut !== "none" ? item.sideDieCut : item.shapedSides ? "cnc" : "none",
        plexi: item.sidePlexi,
        plexiMaterialId: item.sidePlexiMaterialId,
        lighting: item.sideLighting,
        branding: item.sideBranding,
        lettersKind: item.sideLettersKind,
        lettersMaterialId: item.sideLettersMaterialId,
        lettersWidthCm: item.sideLettersWidthCm,
        lettersHeightCm: item.sideLettersHeightCm,
        lettersCount: item.sideLettersCount,
        lettersLit: item.sideLettersLit,
        lettersStandoffs: item.sideLettersStandoffs,
      },
    },
  ];
}

export function hasAnyPrintOnItem(item: ManualItemConfig): boolean {
  const headerPrint = item.headerKind !== "none" && (item.headerBranding === "print" || item.headerBranding === "both");
  const sidePrint = resolvedActiveSides(item).some(
    ({ spec }) => spec.branding === "print" || spec.branding === "both",
  );
  const backPrint = item.backKind !== "none" && (item.backBranding === "print" || item.backBranding === "both");
  const frontPrint = item.frontBranding === "print" || item.frontBranding === "both";
  const shelfPrint = item.shelfCount > 0 && item.printEnabled && item.printFaces.shelves;
  return headerPrint || sidePrint || backPrint || frontPrint || shelfPrint || item.printExtraM2 > 0;
}

/** Flat board pieces generated for ONE unit of an item (shown in cm in the UI). */
export function generatedPiecesForItem(item: ManualItemConfig): GeneratedPiecePreview[] {
  const pieces: GeneratedPiecePreview[] = [];
  const activeSides = resolvedActiveSides(item);
  const effectiveSideCount = activeSides.reduce((sum, entry) => sum + entry.quantity, 0);
  const t = item.bodyThicknessMm;
  const tCm = t / 10;
  const innerW = Math.max(1, round2(item.widthCm - (effectiveSideCount >= 2 ? 2 * tCm : effectiveSideCount === 1 ? tCm : 0)));
  const plinthH = item.plinthKind === "none" ? 0 : item.plinthHeightCm;
  const bodyH = Math.max(1, round2(item.heightCm - (item.headerKind !== "none" && item.preset !== "booth" && item.preset !== "signage" ? item.headerHeightCm : 0)));
  const headerW = item.headerWidthCm ?? item.widthCm;
  const headerD = item.headerDepthCm;
  const headerH = item.headerHeightCm;

  const bodyMat = item.bodyMaterial;
  const bodyMatId = item.bodyMaterialId || undefined;
  const backMat = item.backMaterial ?? bodyMat;
  const backMatId = item.backMaterial ? item.backMaterialId || undefined : item.backMaterialId || bodyMatId;
  const backT = item.backThicknessMm ?? t;
  const headerMat = item.headerMaterial ?? bodyMat;
  const headerMatId = item.headerMaterial ? item.headerMaterialId || undefined : item.headerMaterialId || bodyMatId;
  const headerT = item.headerThicknessMm ?? t;

  if (item.includeBody) {
    // Sides (shared or independently customized Left & Right)
    for (const side of activeSides) {
      const sD = Math.min(item.depthCm, side.spec.depthCm ?? item.depthCm);
      const sH = Math.min(item.heightCm, side.spec.heightCm ?? bodyH);
      const sMat = side.spec.material ?? bodyMat;
      const sMatId = side.spec.material ? side.spec.materialId || undefined : side.spec.materialId || bodyMatId;
      const sT = side.spec.thicknessMm ?? t;
      pieces.push({
        name: side.label,
        widthCm: sD,
        heightCm: sH,
        thicknessMm: sT,
        material: sMat,
        materialId: sMatId,
        quantity: side.quantity,
      });
    }

    // Top & Base
    if (item.includeTop) {
      pieces.push({
        name: "Top panel",
        widthCm: item.preset === "counter" ? item.widthCm : innerW,
        heightCm: item.depthCm,
        thicknessMm: t,
        material: bodyMat,
        materialId: bodyMatId,
        quantity: 1,
      });
    }
    if (item.includeBase) {
      pieces.push({
        name: "Base panel",
        widthCm: innerW,
        heightCm: item.depthCm,
        thicknessMm: t,
        material: bodyMat,
        materialId: bodyMatId,
        quantity: 1,
      });
    }

    // Back panel
    if (item.backKind === "mdf_6") {
      pieces.push({
        name: "Back panel (6 mm)",
        widthCm: innerW,
        heightCm: bodyH,
        thicknessMm: 6,
        material: bodyMat === "paint" ? "paint" : "mdf",
        quantity: 1,
      });
    } else if (item.backKind === "same_board") {
      pieces.push({
        name: "Back panel",
        widthCm: innerW,
        heightCm: bodyH,
        thicknessMm: backT,
        material: backMat,
        materialId: backMatId,
        quantity: 1,
      });
    }

    // Counter front panel
    if (item.preset === "counter") {
      pieces.push({
        name: "Counter front panel",
        widthCm: innerW,
        heightCm: Math.max(10, round2(bodyH - plinthH - tCm)),
        thicknessMm: t,
        material: bodyMat,
        materialId: bodyMatId,
        quantity: 1,
      });
    }

    // Plinth
    if (plinthH > 0 && item.plinthKind !== "wheels") {
      pieces.push({
        name: "Plinth front",
        widthCm: innerW,
        heightCm: plinthH,
        thicknessMm: t,
        material: bodyMat,
        materialId: bodyMatId,
        quantity: 1,
      });
      if (item.plinthKind === "setback" || item.preset === "counter") {
        pieces.push({
          name: "Plinth sides & back",
          widthCm: Math.max(10, round2(item.depthCm - 6)),
          heightCm: plinthH,
          thicknessMm: t,
          material: "mdf",
          quantity: 2,
        });
      }
    }

    // Doors
    if (item.doorCount > 0) {
      const doorW = Math.max(15, round2(innerW / item.doorCount));
      const doorH = item.preset === "counter" ? Math.max(20, round2(bodyH - plinthH - 4)) : Math.min(80, Math.max(30, round2(bodyH * 0.4)));
      pieces.push({
        name: item.doorCount === 1 ? "Hinged door" : "Hinged doors",
        widthCm: doorW,
        heightCm: doorH,
        thicknessMm: t,
        material: bodyMat,
        materialId: bodyMatId,
        quantity: item.doorCount,
      });
    }

    // Drawers (front + sides + back + bottom)
    if (item.drawerCount > 0) {
      const drawerW = Math.max(20, round2(innerW - 4));
      const drawerD = Math.min(55, Math.max(25, round2(item.depthCm - 6)));
      const drawerH = 16;
      pieces.push({
        name: "Drawer fronts",
        widthCm: drawerW,
        heightCm: drawerH + 2,
        thicknessMm: t,
        material: bodyMat,
        materialId: bodyMatId,
        quantity: item.drawerCount,
      });
      pieces.push({
        name: "Drawer box sides",
        widthCm: drawerD,
        heightCm: drawerH,
        thicknessMm: 12,
        material: "mdf",
        quantity: item.drawerCount * 2,
      });
      pieces.push({
        name: "Drawer backs",
        widthCm: drawerW,
        heightCm: drawerH,
        thicknessMm: 12,
        material: "mdf",
        quantity: item.drawerCount,
      });
      pieces.push({
        name: "Drawer bottoms",
        widthCm: drawerW,
        heightCm: drawerD,
        thicknessMm: 6,
        material: "mdf",
        quantity: item.drawerCount,
      });
    }
  } else {
    // Cladding / standalone panels even when full carcass isn't built (e.g. stand dressing)
    for (const side of activeSides) {
      const sD = Math.min(item.depthCm, side.spec.depthCm ?? item.depthCm);
      const sH = Math.min(item.heightCm, side.spec.heightCm ?? item.heightCm);
      const sMat = side.spec.material ?? bodyMat;
      const sMatId = side.spec.material ? side.spec.materialId || undefined : side.spec.materialId || bodyMatId;
      const sT = side.spec.thicknessMm ?? t;
      pieces.push({
        name: side.key === "shared" ? "Side cladding panels" : `${side.label} cladding`,
        widthCm: sD,
        heightCm: sH,
        thicknessMm: sT,
        material: sMat,
        materialId: sMatId,
        quantity: side.quantity,
      });
    }
    if (item.backKind === "mdf_6") {
      pieces.push({
        name: "Back cladding panel (6 mm)",
        widthCm: item.widthCm,
        heightCm: item.heightCm,
        thicknessMm: 6,
        material: bodyMat === "paint" ? "paint" : "mdf",
        quantity: 1,
      });
    } else if (item.backKind === "same_board") {
      pieces.push({
        name: "Back cladding panel",
        widthCm: item.widthCm,
        heightCm: item.heightCm,
        thicknessMm: t,
        material: bodyMat,
        materialId: bodyMatId,
        quantity: 1,
      });
    }
  }

  // Shelves (built stands / counters / booths cut board shelves; dressing reuses existing gondola shelves unless body is on)
  if (item.shelfCount > 0 && (item.includeBody || item.preset === "booth")) {
    pieces.push({
      name: "Shelves",
      widthCm: innerW,
      heightCm: item.shelfDepthCm,
      thicknessMm: item.shelfThicknessMm,
      material: item.shelfMaterial,
      materialId: item.shelfMaterialId || undefined,
      quantity: item.shelfCount,
    });
  }

  // Shelf front strips cut from sheet (Plexi 2 mm + polycarbonate 0.5 mm pocket, or printed plexi strip)
  if (item.shelfCount > 0 && item.shelfEdge === "plexi_polycarbonate") {
    pieces.push({
      name: "Shelf front plexi 2 mm",
      widthCm: item.widthCm,
      heightCm: 6,
      thicknessMm: 2,
      material: "glass",
      materialId: "acrylic-clear-2",
      quantity: item.shelfCount,
    });
    pieces.push({
      name: "Shelf price tag pocket (polycarbonate)",
      widthCm: item.widthCm,
      heightCm: 5,
      thicknessMm: 0.5,
      material: "glass",
      materialId: "polycarbonate-0-5",
      quantity: item.shelfCount,
    });
  } else if (item.shelfCount > 0 && item.shelfEdge === "printed_plexi_strip") {
    pieces.push({
      name: "Shelf printed plexi strip 2 mm",
      widthCm: item.widthCm,
      heightCm: 5.5,
      thicknessMm: 2,
      material: "glass",
      materialId: "acrylic-clear-2",
      quantity: item.shelfCount,
    });
  }

  // Side plexi panels (optional acrylic layer on sides)
  for (const side of activeSides) {
    if (!side.spec.plexi) continue;
    const sD = Math.min(item.depthCm, side.spec.depthCm ?? item.depthCm);
    const sH = Math.min(item.heightCm, side.spec.heightCm ?? (item.includeBody ? bodyH : item.heightCm));
    pieces.push({
      name: side.key === "shared" ? "Side plexi panels" : `${side.label} plexi panel`,
      widthCm: sD,
      heightCm: sH,
      thicknessMm: thicknessFromMaterialId(side.spec.plexiMaterialId, 2),
      material: "glass",
      materialId: side.spec.plexiMaterialId || "acrylic-clear-2",
      quantity: side.quantity,
    });
  }

  // Header panel / Boxed header / Lightbox face
  if (item.headerKind === "flat_board") {
    pieces.push({
      name: "Header panel",
      widthCm: headerW,
      heightCm: headerH,
      thicknessMm: headerT,
      material: headerMat,
      materialId: headerMatId,
      quantity: 1,
    });
    if (headerD >= 5) {
      pieces.push({
        name: "Header top & bottom returns",
        widthCm: headerW,
        heightCm: headerD,
        thicknessMm: headerT,
        material: headerMat,
        materialId: headerMatId,
        quantity: 2,
      });
      pieces.push({
        name: "Header side returns",
        widthCm: headerD,
        heightCm: headerH,
        thicknessMm: headerT,
        material: headerMat,
        materialId: headerMatId,
        quantity: 2,
      });
    }
  } else if (item.headerKind === "lightbox") {
    const boxD = Math.max(8, headerD);
    pieces.push({
      name: "Header lightbox back",
      widthCm: headerW,
      heightCm: headerH,
      thicknessMm: headerT,
      material: headerMat,
      materialId: headerMatId,
      quantity: 1,
    });
    pieces.push({
      name: "Lightbox top & bottom returns",
      widthCm: headerW,
      heightCm: boxD,
      thicknessMm: headerT,
      material: headerMat,
      materialId: headerMatId,
      quantity: 2,
    });
    pieces.push({
      name: "Lightbox side returns",
      widthCm: boxD,
      heightCm: headerH,
      thicknessMm: headerT,
      material: headerMat,
      materialId: headerMatId,
      quantity: 2,
    });
    pieces.push({
      name: "Lightbox milky plexi face (4 mm)",
      widthCm: headerW,
      heightCm: headerH,
      thicknessMm: 4,
      material: "glass",
      materialId: "acrylic-opal-4",
      quantity: 1,
    });
  }

  // 3D Letters / 2D Embossed sheets — Header
  const headerLetters = effectiveHeaderLettersKind(item);
  if (headerLetters === "flat_cut") {
    pieces.push({
      name: "Header 3D flat-cut letters sheet",
      widthCm: item.lettersWidthCm,
      heightCm: item.lettersHeightCm,
      thicknessMm: thicknessFromMaterialId(item.lettersMaterialId, 4),
      material: materialKindFromId(item.lettersMaterialId),
      materialId: item.lettersMaterialId || undefined,
      quantity: 1,
    });
  } else if (headerLetters === "embossed_2d") {
    pieces.push({
      name: "Header 2D embossed backing (MDF 10 mm)",
      widthCm: item.lettersWidthCm,
      heightCm: item.lettersHeightCm,
      thicknessMm: 10,
      material: "paint",
      quantity: 1,
    });
    pieces.push({
      name: "Header 2D embossed face sheet",
      widthCm: item.lettersWidthCm,
      heightCm: item.lettersHeightCm,
      thicknessMm: thicknessFromMaterialId(item.lettersMaterialId, 8),
      material: materialKindFromId(item.lettersMaterialId),
      materialId: item.lettersMaterialId || undefined,
      quantity: 1,
    });
  }

  // 3D Letters / 2D Embossed sheets — Sides (shared or independent Left / Right)
  for (const side of activeSides) {
    const sideLetters = effectiveLettersKindForSide(side.spec);
    const prefix = side.key === "shared" ? "Side" : side.label;
    if (sideLetters === "flat_cut") {
      pieces.push({
        name: `${prefix} 3D flat-cut letters sheet`,
        widthCm: side.spec.lettersWidthCm,
        heightCm: side.spec.lettersHeightCm,
        thicknessMm: thicknessFromMaterialId(side.spec.lettersMaterialId, 4),
        material: materialKindFromId(side.spec.lettersMaterialId),
        materialId: side.spec.lettersMaterialId || undefined,
        quantity: side.quantity,
      });
    } else if (sideLetters === "embossed_2d") {
      pieces.push({
        name: `${prefix} 2D embossed backing (MDF 10 mm)`,
        widthCm: side.spec.lettersWidthCm,
        heightCm: side.spec.lettersHeightCm,
        thicknessMm: 10,
        material: "paint",
        quantity: side.quantity,
      });
      pieces.push({
        name: `${prefix} 2D embossed face sheet`,
        widthCm: side.spec.lettersWidthCm,
        heightCm: side.spec.lettersHeightCm,
        thicknessMm: thicknessFromMaterialId(side.spec.lettersMaterialId, 8),
        material: materialKindFromId(side.spec.lettersMaterialId),
        materialId: side.spec.lettersMaterialId || undefined,
        quantity: side.quantity,
      });
    }
  }

  // 3D Letters / Logo sheet — Back panel
  if (item.backKind !== "none" && (item.backBranding === "letters_3d" || item.backBranding === "both")) {
    pieces.push({
      name: "Back 3D logo / letters sheet",
      widthCm: Math.max(30, Math.min(120, Math.round(item.widthCm * 0.6))),
      heightCm: 25,
      thicknessMm: 4,
      material: "glass",
      materialId: "acrylic-opal-4",
      quantity: 1,
    });
  }

  // 3D Letters / Logo sheet — Front / Footer panel
  if (item.frontBranding === "letters_3d" || item.frontBranding === "both") {
    pieces.push({
      name: "Front 3D logo / letters sheet",
      widthCm: Math.max(30, Math.min(100, Math.round(item.widthCm * 0.6))),
      heightCm: 20,
      thicknessMm: 4,
      material: "glass",
      materialId: "acrylic-opal-4",
      quantity: 1,
    });
  }

  // Plexi display cover box (glorifier)
  if (item.plexiTopBox) {
    const coverH = 35;
    pieces.push({
      name: "Plexi cover front & back",
      widthCm: item.widthCm,
      heightCm: coverH,
      thicknessMm: 4,
      material: "glass",
      materialId: "acrylic-clear-4",
      quantity: 2,
    });
    pieces.push({
      name: "Plexi cover sides",
      widthCm: item.depthCm,
      heightCm: coverH,
      thicknessMm: 4,
      material: "glass",
      materialId: "acrylic-clear-4",
      quantity: 2,
    });
    pieces.push({
      name: "Plexi cover top",
      widthCm: item.widthCm,
      heightCm: item.depthCm,
      thicknessMm: 4,
      material: "glass",
      materialId: "acrylic-clear-4",
      quantity: 1,
    });
  }

  // Raised floor platform (deck + perimeter fascia + internal joists)
  if (item.floorEnabled && item.floorKind === "raised_platform") {
    pieces.push({
      name: "Raised floor decking (17 mm)",
      widthCm: item.widthCm,
      heightCm: item.depthCm,
      thicknessMm: 17,
      material: "mdf",
      quantity: 1,
    });
    pieces.push({
      name: "Floor elevation front & back fascia",
      widthCm: item.widthCm,
      heightCm: item.floorElevationCm,
      thicknessMm: 17,
      material: "paint",
      quantity: 2,
    });
    pieces.push({
      name: "Floor elevation side fascia",
      widthCm: item.depthCm,
      heightCm: item.floorElevationCm,
      thicknessMm: 17,
      material: "paint",
      quantity: 2,
    });
    const ribCount = Math.max(2, Math.floor(item.widthCm / 40));
    pieces.push({
      name: "Floor support ribs",
      widthCm: item.depthCm,
      heightCm: Math.max(5, round2(item.floorElevationCm - 1.7)),
      thicknessMm: 17,
      material: "mdf",
      quantity: ribCount,
    });
  }

  // User's extra custom flat pieces
  for (const custom of item.customPieces) {
    pieces.push({
      name: custom.name,
      widthCm: custom.widthCm,
      heightCm: custom.heightCm,
      thicknessMm: custom.thicknessMm,
      material: custom.material,
      materialId: custom.materialId || undefined,
      quantity: custom.quantity,
      custom: true,
    });
  }

  return pieces;
}

function thicknessFromMaterialId(id: string, fallback: number): number {
  const match = id.match(/-(\d+(?:-\d+)?)(?:-|$)/);
  if (!match) return fallback;
  const parsed = Number(match[1].replace("-", "."));
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 50 ? parsed : fallback;
}

function materialKindFromId(id: string): PartMaterial {
  if (id.startsWith("mdf-")) return "paint";
  if (id.startsWith("melamine-")) return "laminate";
  if (id.startsWith("plywood-")) return "wood";
  return "glass";
}

/** Auto-calculated printed area in m² for ONE unit of an item (from per-part branding + custom extra m²). */
export function printAreaM2ForItem(item: ManualItemConfig): number {
  let area = 0;
  const w = item.widthCm / 100;
  const h = item.heightCm / 100;
  const headerW = (item.headerWidthCm ?? item.widthCm) / 100;
  const headerH = item.headerHeightCm / 100;
  const plinthH = item.plinthKind === "none" ? 0 : item.plinthHeightCm / 100;

  if (item.headerKind !== "none" && (item.headerBranding === "print" || item.headerBranding === "both")) {
    area += headerW * headerH;
  }
  for (const side of resolvedActiveSides(item)) {
    if (side.spec.branding === "print" || side.spec.branding === "both") {
      const sD = Math.min(item.depthCm, side.spec.depthCm ?? item.depthCm) / 100;
      const sH = Math.min(item.heightCm, side.spec.heightCm ?? item.heightCm) / 100;
      area += side.quantity * sD * sH;
    }
  }
  if (item.backKind !== "none" && (item.backBranding === "print" || item.backBranding === "both")) {
    area += w * h;
  }
  if (item.frontBranding === "print" || item.frontBranding === "both") {
    area += item.preset === "counter" ? w * Math.max(0.3, h - plinthH) : w * Math.max(0.25, plinthH + 0.3);
  }
  if (item.printEnabled && item.printFaces.shelves && item.shelfCount > 0) {
    area += item.shelfCount * w * 0.06;
  }
  area += item.printExtraM2;

  return round2(Math.max(0, area));
}

/** Auto-calculated LED strip meters for ONE unit of an item. */
export function ledMetersForItem(item: ManualItemConfig): number {
  let meters = 0;
  const w = item.widthCm / 100;
  const d = item.depthCm / 100;
  const headerW = (item.headerWidthCm ?? item.widthCm) / 100;
  const headerLetters = effectiveHeaderLettersKind(item);

  if (item.ledUnderShelves && item.shelfCount > 0) meters += item.shelfCount * w;
  if (item.ledHeader || item.headerKind === "lightbox") meters += headerW * 2;
  for (const side of resolvedActiveSides(item)) {
    const sH = (side.spec.heightCm ?? item.heightCm) / 100;
    if (side.spec.lighting) meters += side.quantity * sH * 2;
    const sLetters = effectiveLettersKindForSide(side.spec);
    if (sLetters !== "none" && side.spec.lettersLit) {
      meters += side.quantity * (side.spec.lettersWidthCm / 100) * 1.5;
    }
  }
  if (headerLetters !== "none" && item.lettersLit) meters += (item.lettersWidthCm / 100) * 1.5;
  if (item.ledFloorIndirect && item.floorEnabled) meters += 2 * (w + d);
  meters += item.ledExtraMeters;
  return round2(Math.max(0, meters));
}

/** Smart workshop labor hours suggested from boards, paint, CNC/laser features, and print area. */
export function suggestLaborHours(
  config: ManualQuoteConfig,
  totalBoardCount: number,
  hasPaintedBoards: boolean,
  totalPrintM2: number,
): SuggestedLabor {
  const totalUnits = config.items.reduce((sum, item) => sum + item.quantity, 0);
  const hasBuiltBody = config.items.some((item) => item.includeBody || item.customPieces.length > 0 || item.floorEnabled);
  const hasCncDieCut = config.items.some(
    (item) => item.shapedSides || resolvedActiveSides(item).some((s) => s.spec.dieCut === "cnc"),
  );
  const hasMdfLetters = config.items.some((item) => {
    const hKind = effectiveHeaderLettersKind(item);
    const hMdf = (hKind === "flat_cut" || hKind === "embossed_2d") && (hKind === "embossed_2d" || item.lettersMaterialId.startsWith("mdf-"));
    const sMdf = resolvedActiveSides(item).some(({ spec }) => {
      const sKind = effectiveLettersKindForSide(spec);
      return (sKind === "flat_cut" || sKind === "embossed_2d") && (sKind === "embossed_2d" || spec.lettersMaterialId.startsWith("mdf-"));
    });
    return hMdf || sMdf;
  });
  const hasAcrylicOrPvcLaser = config.items.some((item) => {
    const hKind = effectiveHeaderLettersKind(item);
    const sides = resolvedActiveSides(item);
    const hasSideLaser = sides.some(({ spec }) => {
      const sKind = effectiveLettersKindForSide(spec);
      return spec.plexi || spec.dieCut === "laser" || (sKind !== "none" && !spec.lettersMaterialId.startsWith("mdf-"));
    });
    const hasBackOrFront3D =
      (item.backKind !== "none" && (item.backBranding === "letters_3d" || item.backBranding === "both")) ||
      item.frontBranding === "letters_3d" ||
      item.frontBranding === "both";
    return (
      item.shelfEdge === "plexi_polycarbonate" ||
      item.shelfEdge === "printed_plexi_strip" ||
      item.plexiTopBox ||
      hasSideLaser ||
      item.headerKind === "lightbox" ||
      (hKind !== "none" && !item.lettersMaterialId.startsWith("mdf-")) ||
      hasBackOrFront3D
    );
  });

  // Carpentry / fabrication scales with boards + unit assembly
  const workshopHours = hasBuiltBody
    ? Math.max(2, roundHalf(totalBoardCount * 1.25 + totalUnits * 1.5))
    : totalUnits > 0 && (totalBoardCount > 0 || config.items.some((item) => item.preset === "dressing" || item.preset === "signage"))
      ? Math.max(1, roundHalf(totalUnits * 1))
      : 0;

  // Spray painting hours when painted MDF is present
  const paintHours = hasPaintedBoards ? Math.max(1.5, roundHalf(totalBoardCount * 1.0)) : 0;

  // CNC routing hours for shaped/die-cut sides, MDF letters, or multi-board builds
  let cncHours = 0;
  if (hasCncDieCut) cncHours += Math.max(1, roundHalf(totalUnits * 0.75));
  if (hasMdfLetters) cncHours += Math.max(0.5, roundHalf(totalUnits * 0.5));
  if (cncHours === 0 && totalBoardCount >= 4) cncHours = roundHalf(totalBoardCount * 0.25);

  // Laser hours for plexi/acrylic/polycarbonate cuts, laser die-cut sides & letters
  const laserHours = hasAcrylicOrPvcLaser ? Math.max(0.5, roundHalf(totalUnits * 0.5)) : 0;

  // Artwork preparation when printing or 3D signage is enabled
  const hasLetters = config.items.some(
    (item) =>
      effectiveHeaderLettersKind(item) !== "none" ||
      effectiveSideLettersKind(item) !== "none" ||
      (item.backKind !== "none" && (item.backBranding === "letters_3d" || item.backBranding === "both")) ||
      item.frontBranding === "letters_3d" ||
      item.frontBranding === "both",
  );
  const artworkHours = totalPrintM2 > 0 || hasLetters ? Math.max(0.5, roundHalf(0.5 + totalPrintM2 * 0.1)) : 0;

  return { workshopHours, paintHours, cncHours, laserHours, artworkHours };
}

type BookLookup = {
  item: (id: string) => { name: string; group: QuoteGroup; unit: string; priceCents: number } | undefined;
  catalog: (sku: string) => { name: string; group: QuoteGroup; unit: string; priceCents: number } | undefined;
};

function makeLookup(book: PriceBook): BookLookup {
  const itemsById = new Map(book.items.map((entry) => [entry.id, entry]));
  const catalogList = applyPriceBook(seedCatalog(), book);
  const catalogBySku = new Map(catalogList.map((entry) => [entry.sku, entry]));
  return {
    item: (id) => itemsById.get(id),
    catalog: (sku) => {
      const found = catalogBySku.get(sku);
      if (!found) return undefined;
      return { name: found.name, group: found.category as QuoteGroup, unit: found.unit, priceCents: found.unitCostCents };
    },
  };
}

function driverIdForWatts(watts: number): { id: string; count: number } {
  if (watts <= 60) return { id: "led-driver-60", count: 1 };
  if (watts <= 100) return { id: "led-driver-100", count: 1 };
  if (watts <= 150) return { id: "led-driver-150", count: 1 };
  if (watts <= 200) return { id: "led-driver-200", count: 1 };
  if (watts <= 300) return { id: "led-driver-300", count: 1 };
  return { id: "led-driver-400", count: Math.max(1, Math.ceil(watts / 400)) };
}

function printLabel(type: ManualItemConfig["printType"]): string {
  switch (type) {
    case "vinyl_laminated":
      return "Branding vinyl high-resolution";
    case "vinyl_only":
      return "Branding vinyl / sticker print";
    case "direct_plexi":
      return "Direct UV print on plexi";
    case "direct_pvc":
      return "Direct UV print on PVC / foam";
    case "backlit":
      return "Backlit visual high-resolution";
  }
}

function materialDisplayName(material: PartMaterial, materialId: string | undefined, book: PriceBook): string {
  if (materialId) {
    const found = book.materials.find((m) => m.id === materialId);
    if (found) return found.name;
  }
  switch (material) {
    case "paint":
      return "Painted MDF";
    case "mdf":
      return "Raw MDF";
    case "laminate":
      return "Melamine";
    case "wood":
      return "Plywood";
    case "glass":
      return "Acrylic / Plexi";
    case "metal":
      return "Metal";
  }
}

/** Build detailed client-facing quotation specification lines ("Label: Value") for one manual item. */
export function buildManualItemSpecs(item: ManualItemConfig, book: PriceBook): string[] {
  const specs: string[] = [];
  const push = (label: string, value: string) => {
    const clean = value.trim();
    if (!clean || specs.length >= 12) return;
    specs.push(`${label}: ${clean}`.slice(0, 198));
  };

  // 1. Dimensions & Quantity
  const qtyText = item.quantity > 1 ? ` · Qty ${item.quantity} units` : "";
  push("Dimensions", `${item.widthCm} × ${item.depthCm} × ${item.heightCm} cm (W × D × H)${qtyText}`);

  // 2. Main Material / Structure
  const bodyDesc = item.includeBody
    ? `${materialDisplayName(item.bodyMaterial, item.bodyMaterialId, book)} (${item.bodyThicknessMm} mm)`
    : "Cladding / signage only (no main carcass)";
  push("Material", bodyDesc);

  // 3. Header
  const headerStyle = deriveHeaderStyle(item);
  if (headerStyle !== "none") {
    const hW = item.headerWidthCm ?? item.widthCm;
    const hT = item.headerThicknessMm ?? item.bodyThicknessMm;
    const hMat = `${materialDisplayName(item.headerMaterial ?? item.bodyMaterial, item.headerMaterialId, book)} ${hT} mm`;
    const styleLabel =
      headerStyle === "lightbox"
        ? "Backlit lightbox (milky plexi + LEDs)"
        : headerStyle === "shape_2d_lit"
          ? "2D/3D embossed shape + LED lighting"
          : headerStyle === "shape_2d"
            ? "2D/3D cut shape"
            : "Vinyl branded header";
    const hParts = [`${hW} × ${item.headerDepthCm} × ${item.headerHeightCm} cm`, styleLabel, hMat];
    const hLetters = effectiveHeaderLettersKind(item);
    if (hLetters !== "none") {
      const lKind = hLetters === "built_up" ? "built-up 3D" : hLetters === "embossed_2d" ? "2D embossed" : "flat-cut 3D";
      hParts.push(`${item.lettersCount} ${lKind} letters (${item.lettersWidthCm} × ${item.lettersHeightCm} cm)`);
      if (item.lettersStandoffs) hParts.push("chrome standoffs");
    }
    if (item.headerBranding === "both") hParts.push("vinyl + 3D letters");
    push("Header", hParts.join(" · "));
  }

  // 4. Sides (shared or independent Left & Right)
  const activeSides = resolvedActiveSides(item);
  if (activeSides.length > 0) {
    const defaultBodyH = Math.max(
      1,
      round2(item.heightCm - (item.headerKind !== "none" && item.preset !== "booth" && item.preset !== "signage" ? item.headerHeightCm : 0)),
    );
    for (const side of activeSides) {
      const sT = side.spec.thicknessMm ?? item.bodyThicknessMm;
      const sMat = `${materialDisplayName(side.spec.material ?? item.bodyMaterial, side.spec.materialId, book)} ${sT} mm`;
      const sD = Math.min(item.depthCm, side.spec.depthCm ?? item.depthCm);
      const sH = Math.min(item.heightCm, side.spec.heightCm ?? defaultBodyH);
      const heading = side.key === "shared" ? "Sides" : side.label;
      const sizeText =
        side.key === "shared"
          ? `${side.quantity} ${side.quantity === 1 ? "side" : "sides"} (${sD} × ${sH} cm)`
          : `${sD} × ${sH} cm`;
      const details: string[] = [sizeText, sMat];
      if (side.spec.dieCut === "cnc") details.push("CNC die-cut");
      if (side.spec.dieCut === "laser") details.push("Laser die-cut");
      if (side.spec.branding === "print") details.push("vinyl print");
      if (side.spec.branding === "letters_3d") details.push("3D letters");
      if (side.spec.branding === "both") details.push("vinyl print + 3D letters");
      if (side.spec.plexi) {
        const plexiName = book.materials.find((m) => m.id === side.spec.plexiMaterialId)?.name;
        details.push(plexiName ? `plexi panel (${plexiName})` : "plexi panel");
      }
      if (side.spec.lighting) details.push("LED lighting");
      push(heading, details.join(" · "));
    }
  }

  // 5. Back panel
  if (item.backKind !== "none") {
    const bMat = materialDisplayName(item.backMaterial ?? item.bodyMaterial, item.backMaterialId, book);
    const bT = item.backThicknessMm ?? item.bodyThicknessMm;
    const backLabel =
      item.backKind === "metal_perforated"
        ? "Perforated metal (powder-coated)"
        : item.backKind === "same_board"
          ? `${bMat} (${bT} mm)`
          : "MDF 6 mm";
    const backBrand =
      item.backBranding === "both"
        ? " · vinyl print + 3D logo"
        : item.backBranding === "print"
          ? " · vinyl print"
          : item.backBranding === "letters_3d"
            ? " · 3D logo"
            : "";
    push("Back Panel", `${backLabel}${backBrand}`);
  }

  // 6. Shelves
  if (item.shelfCount > 0) {
    const shelfDetails: string[] = [`${item.shelfCount} ${item.shelfCount === 1 ? "shelf" : "shelves"} (${item.shelfDepthCm} cm deep)`];
    if (item.shelfEdge === "plexi_polycarbonate") shelfDetails.push("plexi + polycarbonate price strip");
    else if (item.shelfEdge === "data_strip") shelfDetails.push("plastic price data strip");
    else if (item.shelfEdge === "printed_plexi_strip") shelfDetails.push("printed plexi front strip");
    else if (item.shelfEdge === "alu_price_rail") shelfDetails.push("aluminium price rail");
    if (item.ledUnderShelves) shelfDetails.push("under-shelf LED lighting");
    if (item.shelfTalkerCount > 0) shelfDetails.push(`${item.shelfTalkerCount} shelf talkers`);
    if (item.wobblerCount > 0) shelfDetails.push(`${item.wobblerCount} wobblers`);
    push("Shelves", shelfDetails.join(" · "));
  }

  // 7. Hooks (only valid when back panel is perforated metal)
  if (item.hookCount > 0 && item.backKind === "metal_perforated") {
    const hookType = item.hookStyle === "double" ? "double" : "single";
    const polyLabel = item.hookPolycarbonate ? "with polycarbonate price tag" : "without polycarbonate";
    push("Hooks", `${item.hookCount} × ${hookType} metal hooks, ${item.hookSizeCm} cm (${polyLabel})`);
  }

  // 8. Base, footrail & storage
  const baseBits: string[] = [];
  if (item.plinthKind !== "none") {
    const plinthLabel =
      item.plinthKind === "setback"
        ? `Setback plinth (${item.plinthHeightCm} cm)`
        : item.plinthKind === "flush"
          ? `Flush plinth (${item.plinthHeightCm} cm)`
          : item.plinthKind === "feet"
            ? `Levelling feet (${item.plinthHeightCm} cm)`
            : "Lockable caster wheels";
    baseBits.push(plinthLabel);
  }
  if (item.footrailMeters > 0) {
    const mountLabel =
      item.footrailMount === "detached"
        ? "floor-mounted / detached from stand"
        : item.footrailMount === "both"
          ? "stand + floor mounted"
          : "attached to stand";
    baseBits.push(`Stainless footrail (${item.footrailMeters} m, ${mountLabel})`);
  }
  if (item.doorCount > 0) {
    const latch = item.doorLatch === "lock" ? "key lock" : item.doorLatch === "push_italian" ? "Italian push latch" : "push latch";
    baseBits.push(`${item.doorCount} ${item.doorCount === 1 ? "door" : "doors"} (${latch})`);
  }
  if (item.drawerCount > 0) baseBits.push(`${item.drawerCount} ${item.drawerCount === 1 ? "drawer" : "drawers"}${item.drawerLocks ? " with locks" : ""}`);
  if (item.frontBranding !== "none") {
    baseBits.push(`Front ${item.frontBranding === "both" ? "print + 3D logo" : item.frontBranding === "letters_3d" ? "3D logo" : "vinyl print"}`);
  }
  if (baseBits.length > 0) push("Base & Storage", baseBits.join(" · "));

  // 9. Print media summary (if print is active)
  const printM2 = printAreaM2ForItem(item);
  if (printM2 > 0) {
    push("Printing", `${printLabel(item.printType)} (${printM2} m² / unit)`);
  }

  // 10. Lighting & Electrical
  const lightBits: string[] = [];
  const ledM = ledMetersForItem(item);
  if (ledM > 0) {
    const prof =
      item.ledProfileKind === "recessed"
        ? ", recessed alu profile"
        : item.ledProfileKind === "surface"
          ? ", surface alu profile"
          : item.ledProfileKind === "alu_12x7"
            ? ", 12×7 mm profile"
            : "";
    lightBits.push(`${ledM} m LED strip${prof} + power supply`);
  }
  if (item.includeDimmer && (ledM > 0 || item.neonMeters > 0)) lightBits.push("12V dimmer");
  if (item.neonMeters > 0) lightBits.push(`${item.neonMeters} m neon flex`);
  if (item.spotlightCount > 0) lightBits.push(`${item.spotlightCount} spotlights`);
  if (item.t5TubeCount > 0) lightBits.push(`${item.t5TubeCount} T5 tubes`);
  if (item.powerStripCount > 0) lightBits.push(`${item.powerStripCount} power strips`);
  if (item.includeBreaker) lightBits.push("electrical breaker");
  if (lightBits.length > 0) push("Lighting", lightBits.join(" · "));

  // 11. TV, Flooring, Special Fabrication & Custom pieces
  const extraBits: string[] = [];
  if (item.tvCount > 0) extraBits.push(`${item.tvCount} TV screen(s) with mount & player`);
  if (item.floorEnabled) {
    extraBits.push(item.floorKind === "carpet" ? "Carpet flooring" : `Raised MDF platform (${item.floorElevationCm} cm high)`);
  }
  if (item.plexiTopBox) extraBits.push("Clear plexi 4 mm top cover box");
  if (item.steelFrameKg > 0) extraBits.push(`Steel support frame (${item.steelFrameKg} kg)`);
  if (item.customPieces.length > 0) {
    extraBits.push(item.customPieces.map((p) => `${p.name} (${p.widthCm}×${p.heightCm} cm)`).join(", "));
  }
  if (extraBits.length > 0) push("Extras", extraBits.join(" · "));

  return specs;
}

/** Build detailed client-facing specification lines for the job-wide delivery & installation row. */
export function buildDeliverySpecs(config: ManualQuoteConfig): string[] {
  const specs: string[] = [];
  if (config.transportTrips > 0) {
    const location =
      config.deliveryZone === "out_of_beirut"
        ? `Out of Beirut${config.deliveryCity.trim() ? ` — ${config.deliveryCity.trim()}` : ""}`
        : "Beirut";
    specs.push(`Delivery: ${location}${config.transportTrips > 1 ? ` (${config.transportTrips} trips)` : ""}`);
  }
  const packing: string[] = [];
  if (config.wrappingRolls > 0) packing.push("stretch film");
  if (config.bubbleWrapRolls > 0) packing.push("bubble wrap");
  if (config.packagingSets > 0) packing.push("protective packaging");
  if (packing.length > 0) specs.push(`Packing: ${packing.join(" + ")}`);

  const services: string[] = [];
  if (config.siteVisitCount > 0) services.push("Site visit & measurements");
  if (config.installHours > 0) services.push(`On-site installation (${config.installHours} h)`);
  if (config.dismantleHours > 0) services.push(`Dismantling (${config.dismantleHours} h)`);
  if (config.electricianHours > 0) services.push(`Electrician (${config.electricianHours} h)`);
  if (services.length > 0) specs.push(`Services: ${services.join(" · ")}`);
  return specs;
}

/**
 * Compile the clickable ManualQuoteConfig into a real DesignDocument + Costing using the shop's
 * live PriceBook and exact board-nesting engine (`priceBoardPieces`).
 * Preserves any user-added custom CostPanel lines and any edited Quotation row titles/sell prices.
 */
export function compileManualQuote(
  config: ManualQuoteConfig,
  book: PriceBook,
  currentDocument: DesignDocument,
  currentCosting: Costing,
): ManualCompileResult {
  const lookup = makeLookup(book);
  const multiItem = config.items.length > 1;
  const warnings: string[] = [];

  // Build item titles map (each item gets a stable group id when multi-item, or single title)
  const itemIds = new Map<string, string>();
  const groups: Record<string, string> = {};
  config.items.forEach((item, index) => {
    const title = item.quantity > 1 ? `${item.name} (×${item.quantity})` : item.name;
    const id = multiItem
      ? resolveItemId({ ...currentDocument, groups }, itemKeySlug(item, index))
      : resolveItemId({ ...currentDocument, groups }, item.name);
    itemIds.set(item.id, id);
    groups[id] = title.slice(0, 80);
  });

  // 1. Collect all flat board pieces across all items (multiplied by item.quantity)
  const hasMetalSheetInBook = boardsForMainMaterial("metal", book).length > 0;
  const sheetMetalKgByItem = new Map<string, { kg: number; thicknessMm: number }>();
  const allBoardPieces: BoardPieceInput[] = [];
  for (const item of config.items) {
    const groupTitle = groups[itemIds.get(item.id)!];
    const generated = generatedPiecesForItem(item);
    for (const piece of generated) {
      const effectiveMatId = piece.materialId ?? resolveDefaultBoardId(piece.material, piece.thicknessMm, book);
      // If Metal is chosen and no metal sheet exists in Price Book yet, fabricate via fab-steel (kg)
      if (piece.material === "metal" && !effectiveMatId && !hasMetalSheetInBook) {
        const areaM2 = (piece.widthCm / 100) * (piece.heightCm / 100) * piece.quantity * item.quantity;
        const kg = round2(areaM2 * Math.max(0.8, piece.thicknessMm) * 7.85 * 1.15);
        const prev = sheetMetalKgByItem.get(item.id);
        sheetMetalKgByItem.set(item.id, {
          kg: round2((prev?.kg ?? 0) + kg),
          thicknessMm: piece.thicknessMm,
        });
        continue;
      }
      allBoardPieces.push({
        name: piece.name,
        width: cmToMm(piece.widthCm),
        height: cmToMm(piece.heightCm),
        thickness: piece.thicknessMm,
        material: piece.material,
        ...(effectiveMatId ? { materialId: effectiveMatId } : {}),
        quantity: piece.quantity * item.quantity,
        ...(multiItem ? { item: groupTitle } : {}),
      });
    }
  }

  // Run ProInk's exact board-nesting & finishing engine (boards + edge banding + primer + PU paint)
  const docWithGroups: DesignDocument = {
    ...currentDocument,
    groups,
  };
  const pricedBoards =
    allBoardPieces.length > 0
      ? priceBoardPieces(docWithGroups, allBoardPieces, book)
      : {
          document: docWithGroups,
          groupsChanged: false,
          extras: [],
          boards: [],
          other: [],
          totalCents: 0,
          unpriced: [],
          sparse: [],
        };

  // Remap group ids returned by priceBoardPieces onto our itemIds map so extras match item sections
  const itemIdByTitle = new Map<string, string>();
  for (const [id, title] of Object.entries(pricedBoards.document.groups ?? {})) {
    itemIdByTitle.set(title, id);
  }
  const resolvedItemIdFor = (item: ManualItemConfig): string | undefined => {
    if (!multiItem) return undefined;
    const title = groups[itemIds.get(item.id)!];
    return itemIdByTitle.get(title) ?? itemIds.get(item.id);
  };

  // 2. Build deterministic manual extras (`mp-...`)
  const manualExtras: ExtraLine[] = [];
  let seq = 0;
  const pushFromBook = (
    slug: string,
    itemId: string,
    quantity: number,
    options?: { description?: string; item?: string; reason?: string },
  ) => {
    if (quantity <= 0) return;
    const found = lookup.item(itemId);
    if (!found) return;
    seq += 1;
    manualExtras.push({
      id: `mp-${slug}-${seq}`,
      description: (options?.description ?? found.name).slice(0, 160),
      group: found.group,
      quantity: round2(quantity),
      unit: found.unit.slice(0, 20),
      unitCents: found.priceCents,
      source: "data",
      ref: `item:${itemId}`,
      ...(options?.reason ? { reason: options.reason } : {}),
      ...(options?.item ? { item: options.item } : {}),
    });
  };

  const pushFromCatalog = (
    slug: string,
    sku: string,
    quantity: number,
    options?: { description?: string; item?: string; reason?: string },
  ) => {
    if (quantity <= 0) return;
    const found = lookup.catalog(sku);
    if (!found) return;
    seq += 1;
    manualExtras.push({
      id: `mp-${slug}-${seq}`,
      description: (options?.description ?? found.name).slice(0, 160),
      group: found.group,
      quantity: round2(quantity),
      unit: found.unit.slice(0, 20),
      unitCents: found.priceCents,
      source: "data",
      ref: `catalog:${sku}`,
      ...(options?.reason ? { reason: options.reason } : {}),
      ...(options?.item ? { item: options.item } : {}),
    });
  };

  const pushEstimate = (
    slug: string,
    description: string,
    group: QuoteGroup,
    quantity: number,
    unit: string,
    unitCents: number,
    options?: { item?: string; reason?: string },
  ) => {
    if (quantity <= 0) return;
    seq += 1;
    manualExtras.push({
      id: `mp-${slug}-${seq}`,
      description: description.slice(0, 160),
      group,
      quantity: round2(quantity),
      unit: unit.slice(0, 20),
      unitCents,
      source: "new",
      ...(options?.reason ? { reason: options.reason } : {}),
      ...(options?.item ? { item: options.item } : {}),
    });
  };

  let totalPrintM2 = 0;
  let totalLedMeters = 0;

  for (const item of config.items) {
    const qty = item.quantity;
    const targetItem = resolvedItemIdFor(item);
    const wM = item.widthCm / 100;
    const dM = item.depthCm / 100;
    const hM = item.heightCm / 100;

    // Venue / structural sanity warnings
    if (item.heightCm > 400 && item.steelFrameKg === 0) {
      warnings.push(`${item.name} is over 400 cm high — consider adding a steel support frame.`);
    }
    if (item.includeBody && item.heightCm >= 160 && item.depthCm < 30) {
      warnings.push(`${item.name} is tall (${item.heightCm} cm) and shallow (${item.depthCm} cm) — verify floor stability or add weight/bracing.`);
    }

    // Perforated metal back (powder-coated)
    if (item.backKind === "metal_perforated") {
      const backM2 = round2(wM * hM * qty);
      pushEstimate(
        "metal-back",
        "Perforated metal back panel, powder-coated",
        "structure",
        backM2,
        "m2",
        4500,
        { item: targetItem, reason: "Powder-coated perforated back sheet for hooks" },
      );
    }

    // Levelling feet + plinth clips, or caster wheels
    if (item.plinthKind === "feet") {
      const feetPerUnit = 4 + Math.max(0, Math.floor(wM - 1)) * 2;
      const clipsPerUnit = Math.max(2, Math.ceil(wM) * 2);
      pushFromBook("feet", "hw-feet", feetPerUnit * qty, { item: targetItem });
      pushFromBook("plinth-clips", "hw-plinth-clips", clipsPerUnit * qty, { item: targetItem });
    } else if (item.plinthKind === "wheels") {
      pushEstimate("wheels", "Heavy-duty caster wheels (lockable)", "hardware", 4 * qty, "each", 800, {
        item: targetItem,
        reason: "4 wheels per mobile unit",
      });
    }

    // Shelf edges (non-board ones + double-sided tape for printed plexi strip)
    if (item.shelfCount > 0) {
      const shelfRunMeters = item.shelfCount * wM * qty;
      if (item.shelfEdge === "data_strip") {
        pushFromBook("data-strip", "hw-data-strip", Math.ceil(shelfRunMeters / 1.3), { item: targetItem });
      } else if (item.shelfEdge === "alu_price_rail") {
        pushFromBook("alu-rail", "hw-alu-price-rail", Math.ceil(shelfRunMeters), { item: targetItem });
      } else if (item.shelfEdge === "printed_plexi_strip") {
        pushFromBook("strip-tape", "tape-double-clear-12", Math.max(1, Math.ceil(shelfRunMeters / 30)), {
          item: targetItem,
          reason: "Double-sided tape for shelf front plexi strips",
        });
      }
    }

    // Hooks & POS accessories (hooks require a perforated metal back)
    if (item.hookCount > 0 && item.backKind === "metal_perforated") {
      pushFromBook("hooks", item.hookItemId, item.hookCount * qty, { item: targetItem });
    }
    if (item.shelfTalkerCount > 0) {
      pushFromBook("talkers", "pos-shelf-talker", item.shelfTalkerCount * qty, { item: targetItem });
    }
    if (item.wobblerCount > 0) {
      pushFromBook("wobblers", "pos-wobbler", item.wobblerCount * qty, { item: targetItem });
    }

    // Doors & drawers hardware
    if (item.doorCount > 0) {
      pushFromBook("hinges", "hinge-dtc-soft-close", item.doorCount * 2 * qty, { item: targetItem });
      const latchId =
        item.doorLatch === "lock"
          ? "hw-lock"
          : item.doorLatch === "push_italian"
            ? "push-latch-italian"
            : "push-latch-chinese";
      pushFromBook("door-latch", latchId, item.doorCount * qty, { item: targetItem });
    }
    if (item.drawerCount > 0) {
      pushFromBook("slides", item.drawerSlideItemId, item.drawerCount * 2 * qty, { item: targetItem });
      if (item.drawerLocks) {
        pushFromBook("drawer-lock", "drawer-lock", item.drawerCount * qty, { item: targetItem });
      }
    }

    // Header lightbox frame & LEDs
    if (item.headerKind === "lightbox") {
      const headerWcm = item.headerWidthCm ?? item.widthCm;
      const boxM2 = Math.max(0.25, round2((headerWcm / 100) * (item.headerHeightCm / 100) * qty));
      pushFromBook("lightbox", "ltg-lightbox", boxM2, {
        item: targetItem,
        description: `Header lightbox frame & LEDs (${headerWcm} × ${item.headerDepthCm} × ${item.headerHeightCm} cm)`,
      });
    }

    // 3D letters on header: built-up fabrication & standoffs
    const headerLettersKind = effectiveHeaderLettersKind(item);
    if (headerLettersKind === "built_up") {
      const perLetterCents = item.lettersLit ? 4000 : 2500;
      pushEstimate(
        "built-up-letters",
        item.lettersLit ? "Header built-up 3D lit letters (acrylic/metal returns)" : "Header built-up 3D hollow letters",
        "graphics",
        item.lettersCount * qty,
        "each",
        perLetterCents,
        { item: targetItem, reason: "Fabricated hollow 3D letters on header" },
      );
    }
    if (headerLettersKind !== "none" && item.lettersStandoffs) {
      pushFromBook("standoffs", "hw-standoffs", item.lettersCount * 2 * qty, { item: targetItem });
    }

    // 3D letters on sides: built-up fabrication & standoffs (shared or independent Left / Right)
    const activeSidesForLetters = resolvedActiveSides(item);
    for (const side of activeSidesForLetters) {
      const sideLettersKind = effectiveLettersKindForSide(side.spec);
      const idPrefix = side.key === "shared" ? "side" : `${side.key}-side`;
      const descPrefix = side.key === "shared" ? "Side" : side.label;
      if (sideLettersKind === "built_up") {
        const perLetterCents = side.spec.lettersLit ? 4000 : 2500;
        pushEstimate(
          `${idPrefix}-built-up-letters`,
          side.spec.lettersLit
            ? `${descPrefix} built-up 3D lit letters (acrylic/metal returns)`
            : `${descPrefix} built-up 3D hollow letters`,
          "graphics",
          side.spec.lettersCount * side.quantity * qty,
          "each",
          perLetterCents,
          { item: targetItem, reason: `Fabricated hollow 3D letters on ${descPrefix.toLowerCase()}` },
        );
      }
      if (sideLettersKind !== "none" && side.spec.lettersStandoffs) {
        pushFromBook(`${idPrefix}-standoffs`, "hw-standoffs", side.spec.lettersCount * 2 * side.quantity * qty, {
          item: targetItem,
          description: `Chrome standoffs for ${descPrefix.toLowerCase()} 3D letters`,
        });
      }
    }

    // Acrylic glue when plexi top box is enabled
    if (item.plexiTopBox) {
      pushFromBook("acrylic-glue", "glue-acrylic", Math.max(1, Math.ceil(qty / 4)), { item: targetItem });
    }

    // Printing & lamination
    const itemPrintM2 = round2(printAreaM2ForItem(item) * qty);
    totalPrintM2 = round2(totalPrintM2 + itemPrintM2);
    if (itemPrintM2 > 0) {
      const anySideHasPrint = activeSidesForLetters.some(
        ({ spec }) => spec.branding === "print" || spec.branding === "both",
      );
      const media =
        item.headerKind === "lightbox" && item.printType === "vinyl_laminated" && !anySideHasPrint
          ? "backlit"
          : item.printType;
      pushFromBook("print", "gfx-print", itemPrintM2, {
        item: targetItem,
        description: printLabel(media),
      });
      if (media === "vinyl_laminated") {
        pushFromBook("lamination", "gfx-lamination", itemPrintM2, { item: targetItem });
      }
    }

    // Lighting & auto-matched electrical accessories
    const itemLedM = round2(ledMetersForItem(item) * qty);
    totalLedMeters = round2(totalLedMeters + itemLedM);
    if (itemLedM > 0) {
      if (itemLedM > 15 && lookup.item("led-strip-5mm-10m")) {
        pushFromBook("led-strip", "led-strip-5mm-10m", Math.ceil(itemLedM / 10), {
          item: targetItem,
          reason: `${itemLedM} m of LED strip`,
        });
      } else {
        pushFromBook("led-strip", "led-strip-8mm-5m", Math.ceil(itemLedM / 5), {
          item: targetItem,
          reason: `${itemLedM} m of LED strip`,
        });
      }

      if (item.ledProfileKind !== "none") {
        const profileId =
          item.ledProfileKind === "recessed"
            ? "led-profile-recessed"
            : item.ledProfileKind === "alu_12x7"
              ? "led-profile-12x7-1m"
              : "led-profile-surface";
        pushFromBook("led-profile", profileId, Math.ceil(itemLedM), { item: targetItem });
      }
    }

    const itemNeonM = round2(item.neonMeters * qty);
    if (itemNeonM > 0) {
      pushFromBook("neon", "led-neon-8mm", Math.ceil(itemNeonM), { item: targetItem });
    }

    if (item.spotlightCount > 0) {
      pushFromCatalog("spots", "LGT-SPOT", item.spotlightCount * qty, { item: targetItem });
    }
    if (item.t5TubeCount > 0) {
      pushFromBook("t5", "tube-t5-90", item.t5TubeCount * qty, { item: targetItem });
    }

    // Auto-sized LED power supply + cable whenever LEDs or neon are used
    const totalWatts = (itemLedM * 12 + itemNeonM * 10) * 1.25;
    if (totalWatts > 0) {
      const driver = driverIdForWatts(totalWatts);
      pushFromBook("led-driver", driver.id, driver.count, {
        item: targetItem,
        reason: `Sized for ~${Math.round(totalWatts)} W of LED lighting`,
      });
      pushFromBook("led-wire", "cable-bell-2x0-5", Math.max(1, Math.ceil((itemLedM + itemNeonM) / 50)), {
        item: targetItem,
      });
    }

    if (item.includeDimmer && (itemLedM > 0 || itemNeonM > 0)) {
      pushFromBook("dimmer", "dimmer-12v", qty, { item: targetItem });
    }
    if (item.powerStripCount > 0) {
      pushFromBook("socket", "el-socket", item.powerStripCount * qty, { item: targetItem });
    }
    if (item.includeBreaker) {
      pushFromBook("breaker", "el-breaker", qty, { item: targetItem });
    }

    // TV / Screen (auto-includes mount, HDMI, media player)
    if (item.tvCount > 0) {
      const screens = item.tvCount * qty;
      pushFromBook("tv", "av-tv", screens, { item: targetItem });
      pushFromBook("tv-mount", "av-tv-mount", screens, { item: targetItem });
      pushFromBook("tv-hdmi", "av-hdmi", screens, { item: targetItem });
      pushFromBook("tv-player", "av-player", screens, { item: targetItem });
    }

    // Carpet flooring (raised platform decking is cut as boards above)
    if (item.floorEnabled && item.floorKind === "carpet") {
      const floorM2 = round2(wM * dM * qty);
      pushFromCatalog("carpet", "FLR-CARPET", floorM2, { item: targetItem });
    }

    // Counter footrail (tube + brackets + end/floor fittings depending on attached vs floor-mounted)
    if (item.footrailMeters > 0) {
      const railM = round2(item.footrailMeters * qty);
      const bracketsPerUnit = Math.max(2, Math.ceil(item.footrailMeters / 1.2) + 1);
      const mountLabel =
        item.footrailMount === "detached"
          ? "floor-mounted (detached)"
          : item.footrailMount === "both"
            ? "stand + floor mounted"
            : "attached to stand";
      const fittingsPerUnit = item.footrailMount === "attached" ? 2 : bracketsPerUnit + 2;
      pushFromBook("footrail-tube", "hw-foot-rail-tube", railM, {
        item: targetItem,
        description: `Foot rail tube 50 mm — ${mountLabel}`,
      });
      pushFromBook("footrail-brackets", "hw-foot-rail-bracket", bracketsPerUnit * qty, {
        item: targetItem,
        description:
          item.footrailMount === "detached"
            ? "Foot rail floor stanchion posts / brackets"
            : item.footrailMount === "both"
              ? "Foot rail combination stand + floor brackets"
              : "Foot rail stand-mounted brackets",
      });
      pushFromBook("footrail-fittings", "hw-foot-rail-fitting", fittingsPerUnit * qty, {
        item: targetItem,
        description: item.footrailMount === "attached" ? "Foot rail end caps / elbows" : "Foot rail end caps & floor flanges",
      });
    }

    // Sheet metal body / panels (when Metal is chosen without a dedicated metal sheet in Price Book)
    const sheetMetal = sheetMetalKgByItem.get(item.id);
    if (sheetMetal && sheetMetal.kg > 0) {
      pushFromBook("sheet-metal", "fab-steel", sheetMetal.kg, {
        item: targetItem,
        description: `Sheet metal body & panels (${sheetMetal.thicknessMm} mm, powder-coated)`,
        reason: "Estimated from panel area × thickness (steel density + 15% offcuts)",
      });
    }

    // Steel / metal support frame
    if (item.steelFrameKg > 0) {
      pushFromBook("steel", "fab-steel", round2(item.steelFrameKg * qty), { item: targetItem });
    }
  }

  // 3. Hardware & consumables pack (job-wide shared)
  const totalBoardCount = pricedBoards.boards.reduce((sum, board) => sum + board.boards, 0);
  const hasPaintedBoards = allBoardPieces.some((piece) => piece.material === "paint");

  if (config.hardwarePack !== "none") {
    const mult = config.hardwarePack === "light" ? 1 : config.hardwarePack === "standard" ? 2 : 4;
    pushFromBook("pack-screws", "screw-black-30", Math.max(1, Math.ceil(mult * 0.5)));
    if (config.hardwarePack !== "light") {
      pushFromBook("pack-screws-50", "screw-black-50", Math.max(1, Math.ceil(mult * 0.5)));
      pushFromBook("pack-brackets", "bracket-metal-30", mult * 10);
      pushFromBook("pack-glue", "glue-facol-yellow-4", Math.max(1, Math.ceil(mult * 0.5)));
      pushFromBook("pack-silicone", "silicone-clear-neutral", mult);
    }
    if (hasPaintedBoards) {
      pushFromBook("pack-sandpaper", "sandpaper-150", Math.max(1, Math.ceil(mult * 0.5)));
      pushFromBook("pack-masking", "tape-masking-50", mult);
    }
  }

  // 4. Workshop labor (auto-suggested or user-specified hours)
  const suggestedLabor = suggestLaborHours(config, totalBoardCount, hasPaintedBoards, totalPrintM2);
  const labor = config.laborAuto
    ? suggestedLabor
    : {
        workshopHours: config.workshopHours,
        paintHours: config.paintHours,
        cncHours: config.cncHours,
        laserHours: config.laserHours,
        artworkHours: config.artworkHours,
      };

  if (labor.workshopHours > 0) pushFromBook("lab-workshop", "lab-workshop", labor.workshopHours);
  if (labor.paintHours > 0) pushFromBook("lab-paint", "lab-paint", labor.paintHours);
  if (labor.cncHours > 0) pushFromBook("lab-cnc", "lab-cnc", labor.cncHours, { description: "CNC router cutting" });
  if (labor.laserHours > 0) pushFromBook("lab-laser", "lab-cnc", labor.laserHours, { description: "Laser cutting" });
  if (labor.artworkHours > 0) pushFromBook("lab-artwork", "lab-artwork", labor.artworkHours);

  // 5. Wrapping, site visit, delivery & installation (job-wide row on Quotation)
  if (config.wrappingRolls > 0) pushFromBook("stretch-film", "stretch-film", config.wrappingRolls);
  if (config.bubbleWrapRolls > 0) pushFromBook("bubble-wrap", "bubble-wrap", config.bubbleWrapRolls);
  if (config.packagingSets > 0) pushFromBook("packaging", "log-packaging", config.packagingSets);
  if (config.siteVisitCount > 0) {
    pushEstimate("site-visit", "Site visit & taking sizes", "logistics", config.siteVisitCount, "visit", 5000, {
      reason: "On-site measurement before production",
    });
  }
  if (config.transportTrips > 0) {
    const cityLabel = config.deliveryCity.trim();
    const transportDesc =
      config.deliveryZone === "out_of_beirut"
        ? `Delivery & transport — Out of Beirut${cityLabel ? ` (${cityLabel})` : ""}`
        : "Delivery & transport — Beirut";
    if (config.deliveryCustomPriceCents !== undefined) {
      pushEstimate("transport", transportDesc, "logistics", config.transportTrips, "trip", config.deliveryCustomPriceCents, {
        reason: "Custom delivery rate",
      });
    } else {
      pushFromBook("transport", "log-transport", config.transportTrips, { description: transportDesc });
    }
  }
  if (config.installHours > 0) pushFromBook("install", "lab-install", config.installHours);
  if (config.dismantleHours > 0) pushFromBook("dismantle", "lab-dismantle", config.dismantleHours);
  if (config.electricianHours > 0) pushFromBook("electrician", "lab-electrician", config.electricianHours);

  // Merge cleanly: replace `cut-*` boards and `mp-*` manual lines while preserving any custom `+ Item` lines!
  let nextCosting = replaceCutExtras(currentCosting, pricedBoards.extras);
  nextCosting = replaceManualExtras(nextCosting, manualExtras);

  const nextQuote = {
    ...nextCosting.quote,
    productionDays: config.productionDays,
  };

  // Populate client-facing Quotation sections with full item specifications ("Mention all the details in the quotation")
  const tempCosting: Costing = {
    ...nextCosting,
    quote: nextQuote,
    manual: config,
  };
  const costed = applyCosting(produceDesign(pricedBoards.document, seedCatalog(), book).lines, tempCosting);
  const rebuiltSections = clientSections(pricedBoards.document, costed.lines, 20, nextQuote, currentCosting.sections);

  const specsByItemId = new Map<string, string[]>();
  config.items.forEach((item) => {
    const id = resolvedItemIdFor(item);
    if (id) specsByItemId.set(id, buildManualItemSpecs(item, book));
  });
  const deliverySpecs = buildDeliverySpecs(config);
  const singleItemSpecs = !multiItem && config.items[0] ? buildManualItemSpecs(config.items[0], book) : null;

  const sectionsWithSpecs = rebuiltSections.map((section) => {
    if (section.jobWide) {
      return { ...section, specs: deliverySpecs, specsPinned: true };
    }
    const matched = (section.itemId ? specsByItemId.get(section.itemId) : undefined) ?? singleItemSpecs;
    return matched ? { ...section, specs: matched, specsPinned: true } : section;
  });

  nextCosting = {
    ...tempCosting,
    sections: sectionsWithSpecs,
  };

  return {
    document: pricedBoards.document,
    costing: nextCosting,
    boards: pricedBoards.boards,
    sparse: (pricedBoards.sparse ?? []).map((row) => ({
      board: row.board,
      usedPercent: row.usedPercent,
      pieces: row.pieces,
    })),
    unpriced: pricedBoards.unpriced,
    warnings,
    suggestedLabor,
    totalPrintM2,
    totalLedMeters,
    totalBoardCount,
  };
}
