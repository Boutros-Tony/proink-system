import { z } from "zod";
import { partMaterialSchema } from "@/lib/systems/modular/schema";

/**
 * Structured state for the clickable Manual Stand Pricer.
 * All user-facing dimensions are stored in centimeters (cm) and converted to millimeters (mm)
 * when compiled into board pieces and BOM lines.
 */

export const STAND_PRESET_IDS = [
  "display_stand",
  "hook_stand",
  "dressing",
  "counter",
  "signage",
  "booth",
  "custom",
] as const;
export type StandPresetId = (typeof STAND_PRESET_IDS)[number];

export const BACK_KINDS = ["none", "mdf_6", "same_board", "metal_perforated"] as const;
export type BackKind = (typeof BACK_KINDS)[number];

export const PLINTH_KINDS = ["none", "flush", "setback", "feet", "wheels"] as const;
export type PlinthKind = (typeof PLINTH_KINDS)[number];

export const SHELF_EDGE_KINDS = [
  "none",
  "plexi_polycarbonate",
  "data_strip",
  "printed_plexi_strip",
  "alu_price_rail",
] as const;
export type ShelfEdgeKind = (typeof SHELF_EDGE_KINDS)[number];

export const DOOR_LATCH_KINDS = ["push_chinese", "push_italian", "lock"] as const;
export type DoorLatchKind = (typeof DOOR_LATCH_KINDS)[number];

export const HEADER_KINDS = ["none", "flat_board", "lightbox"] as const;
export type HeaderKind = (typeof HEADER_KINDS)[number];

export const HEADER_STYLES = ["none", "vinyl", "shape_2d", "shape_2d_lit", "lightbox"] as const;
export type HeaderStyle = (typeof HEADER_STYLES)[number];

export const DIE_CUT_KINDS = ["none", "cnc", "laser"] as const;
export type DieCutKind = (typeof DIE_CUT_KINDS)[number];

export const HOOK_STYLE_KINDS = ["single", "double"] as const;
export type HookStyleKind = (typeof HOOK_STYLE_KINDS)[number];

export const HOOK_SIZES_CM = [10, 15, 20, 25, 30] as const;

export const DELIVERY_ZONES = ["beirut", "out_of_beirut"] as const;
export type DeliveryZone = (typeof DELIVERY_ZONES)[number];

export const FOOTRAIL_MOUNT_KINDS = ["attached", "detached", "both"] as const;
export type FootrailMountKind = (typeof FOOTRAIL_MOUNT_KINDS)[number];

export const LEBANON_CITIES = [
  "Metn (Antelias / Dbayeh / Jal El Dib)",
  "Baabda / Hazmieh / Hadath",
  "Keserwan (Jounieh / Kaslik / Zouk)",
  "Jbeil (Byblos)",
  "Batroun",
  "Koura / Amioun",
  "Tripoli / North",
  "Akkar",
  "Aley / Bhamdoun",
  "Chouf / Beiteddine",
  "Saida (Sidon)",
  "Nabatieh",
  "Tyre (Sour)",
  "Zahle / Chtaura (Bekaa)",
  "Baalbek / Hermel",
  "Other city",
] as const;

export const LETTERS_KINDS = ["none", "flat_cut", "embossed_2d", "built_up"] as const;
export type LettersKind = (typeof LETTERS_KINDS)[number];

export const SURFACE_BRANDING_KINDS = ["none", "print", "letters_3d", "both"] as const;
export type SurfaceBrandingKind = (typeof SURFACE_BRANDING_KINDS)[number];

export const PRINT_TYPES = [
  "vinyl_laminated",
  "vinyl_only",
  "direct_plexi",
  "direct_pvc",
  "backlit",
] as const;
export type PrintType = (typeof PRINT_TYPES)[number];

export const LED_PROFILE_KINDS = ["none", "surface", "recessed", "alu_12x7"] as const;
export type LedProfileKind = (typeof LED_PROFILE_KINDS)[number];

export const FLOOR_KINDS = ["carpet", "raised_platform"] as const;
export type FloorKind = (typeof FLOOR_KINDS)[number];

export const HARDWARE_PACKS = ["none", "light", "standard", "heavy"] as const;
export type HardwarePack = (typeof HARDWARE_PACKS)[number];

/** Ordered checklist steps every estimator confirms so nothing is missed on a quote. */
export const ITEM_CHECKLIST_STEPS = [
  "basics",
  "sides",
  "back",
  "header",
  "shelves",
  "hooks",
  "base_storage",
  "lighting_extras",
] as const;
export type ItemChecklistStepId = (typeof ITEM_CHECKLIST_STEPS)[number];

export type ChecklistStepId = ItemChecklistStepId | "delivery_labor";

export const ALL_CHECKLIST_STEPS: ChecklistStepId[] = [...ITEM_CHECKLIST_STEPS, "delivery_labor"];

/**
 * Visible wizard steps for a given stand item.
 * Automatically skips "hooks" unless the back panel is perforated metal.
 */
export function activeWizardStepsForItem(item: ManualItemConfig): ChecklistStepId[] {
  return ALL_CHECKLIST_STEPS.filter((step) => step !== "hooks" || item.backKind === "metal_perforated");
}

export const CHECKLIST_STEP_LABEL: Record<ChecklistStepId, string> = {
  basics: "Size & Material",
  sides: "Sides",
  back: "Back Panel",
  header: "Header",
  shelves: "Shelves",
  hooks: "Hooks",
  base_storage: "Base & Storage",
  lighting_extras: "Lighting & Extras",
  delivery_labor: "Delivery & Labor",
};

export const manualCustomPieceSchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().min(1).max(120),
  widthCm: z.number().min(1).max(2000),
  heightCm: z.number().min(1).max(2000),
  thicknessMm: z.number().min(0.5).max(300),
  material: partMaterialSchema,
  materialId: z.string().max(80).optional(),
  quantity: z.number().int().min(1).max(1000).default(1),
});
export type ManualCustomPiece = z.infer<typeof manualCustomPieceSchema>;

export const printFacesSchema = z.object({
  header: z.boolean().default(false),
  sides: z.boolean().default(false),
  back: z.boolean().default(false),
  front: z.boolean().default(false),
  shelves: z.boolean().default(false),
});
export type PrintFaces = z.infer<typeof printFacesSchema>;

/** Per-side independent configuration (for customizing Left Side & Right Side separately). */
export const manualSideConfigSchema = z.object({
  enabled: z.boolean().default(true),
  material: partMaterialSchema.optional(),
  materialId: z.string().max(80).optional(),
  thicknessMm: z.number().min(0.5).max(100).optional(),
  depthCm: z.number().min(0.1).max(10000).optional(),
  heightCm: z.number().min(0.1).max(10000).optional(),
  dieCut: z.enum(DIE_CUT_KINDS).default("none"),
  plexi: z.boolean().default(false),
  plexiMaterialId: z.string().max(80).default("acrylic-clear-2"),
  lighting: z.boolean().default(false),
  branding: z.enum(SURFACE_BRANDING_KINDS).default("none"),
  lettersKind: z.enum(LETTERS_KINDS).default("flat_cut"),
  lettersMaterialId: z.string().max(80).default("acrylic-opal-4"),
  lettersWidthCm: z.number().min(5).max(1000).default(40),
  lettersHeightCm: z.number().min(5).max(300).default(20),
  lettersCount: z.number().int().min(1).max(100).default(6),
  lettersLit: z.boolean().default(false),
  lettersStandoffs: z.boolean().default(false),
});
export type ManualSideConfig = z.infer<typeof manualSideConfigSchema>;

export function createDefaultSideConfig(overrides?: Partial<ManualSideConfig>): ManualSideConfig {
  return manualSideConfigSchema.parse(overrides ?? {});
}

export const manualItemConfigSchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().min(1).max(80),
  preset: z.enum(STAND_PRESET_IDS),
  quantity: z.number().int().min(1).max(500).default(1),

  // Overall dimensions in cm (generous bounds so users can enter any size freely)
  widthCm: z.number().min(0.1).max(10000).default(100),
  depthCm: z.number().min(0.1).max(10000).default(50),
  heightCm: z.number().min(0.1).max(10000).default(200),

  // Body & board structure (material chosen per section)
  includeBody: z.boolean().default(true),
  bodyMaterial: partMaterialSchema.default("paint"),
  bodyMaterialId: z.string().max(80).optional(),
  bodyThicknessMm: z.number().min(0.5).max(100).default(17),
  sideCount: z.number().int().min(0).max(4).default(2),
  /** Optional independent material & thickness for side panels (defaults to body when omitted). */
  sideMaterial: partMaterialSchema.optional(),
  sideMaterialId: z.string().max(80).optional(),
  sideThicknessMm: z.number().min(0.5).max(100).optional(),
  /** Optional custom dimensions for side panels (cm). Cannot exceed overall stand depth/height. */
  sideDepthCm: z.number().min(0.1).max(10000).optional(),
  sideHeightCm: z.number().min(0.1).max(10000).optional(),
  sideDieCut: z.enum(DIE_CUT_KINDS).default("none"),
  sidePlexi: z.boolean().default(false),
  sidePlexiMaterialId: z.string().max(80).default("acrylic-clear-2"),
  sideLighting: z.boolean().default(false),
  sideBranding: z.enum(SURFACE_BRANDING_KINDS).default("none"),
  sideLettersKind: z.enum(LETTERS_KINDS).default("flat_cut"),
  sideLettersMaterialId: z.string().max(80).default("acrylic-opal-4"),
  sideLettersWidthCm: z.number().min(5).max(1000).default(40),
  sideLettersHeightCm: z.number().min(5).max(300).default(20),
  sideLettersCount: z.number().int().min(1).max(100).default(6),
  sideLettersLit: z.boolean().default(false),
  sideLettersStandoffs: z.boolean().default(false),
  /** When true, Left Side and Right Side are configured independently via leftSide / rightSide. */
  sidesSplit: z.boolean().default(false),
  leftSide: manualSideConfigSchema.optional(),
  rightSide: manualSideConfigSchema.optional(),

  includeTop: z.boolean().default(true),
  includeBase: z.boolean().default(true),
  backKind: z.enum(BACK_KINDS).default("mdf_6"),
  backMaterial: partMaterialSchema.optional(),
  backMaterialId: z.string().max(80).optional(),
  backThicknessMm: z.number().min(0.5).max(100).optional(),
  backBranding: z.enum(SURFACE_BRANDING_KINDS).default("none"),
  shapedSides: z.boolean().default(false),

  // Plinth / base
  plinthKind: z.enum(PLINTH_KINDS).default("flush"),
  plinthHeightCm: z.number().min(0).max(60).default(10),
  frontBranding: z.enum(SURFACE_BRANDING_KINDS).default("none"),

  // Shelves, hooks & storage
  shelfCount: z.number().int().min(0).max(30).default(4),
  shelfDepthCm: z.number().min(0.1).max(10000).default(45),
  shelfMaterial: partMaterialSchema.default("paint"),
  shelfMaterialId: z.string().max(80).optional(),
  shelfThicknessMm: z.number().min(0.5).max(100).default(17),
  shelfEdge: z.enum(SHELF_EDGE_KINDS).default("none"),

  hookCount: z.number().int().min(0).max(500).default(0),
  hookStyle: z.enum(HOOK_STYLE_KINDS).default("single"),
  hookPolycarbonate: z.boolean().default(false),
  hookSizeCm: z.number().int().min(5).max(50).default(20),
  hookItemId: z.string().max(80).default("hook-single-20-perforated"),

  doorCount: z.number().int().min(0).max(20).default(0),
  doorLatch: z.enum(DOOR_LATCH_KINDS).default("push_chinese"),
  drawerCount: z.number().int().min(0).max(20).default(0),
  drawerSlideItemId: z.string().max(80).default("slide-400"),
  drawerLocks: z.boolean().default(false),

  shelfTalkerCount: z.number().int().min(0).max(200).default(0),
  wobblerCount: z.number().int().min(0).max(200).default(0),

  // Header & 3D letters on header (with explicit W × D × H in cm & optional own material/thickness)
  headerKind: z.enum(HEADER_KINDS).default("flat_board"),
  headerMaterial: partMaterialSchema.optional(),
  headerMaterialId: z.string().max(80).optional(),
  headerThicknessMm: z.number().min(0.5).max(100).optional(),
  headerWidthCm: z.number().min(0.1).max(10000).optional(),
  headerDepthCm: z.number().min(0.1).max(1000).default(15),
  headerHeightCm: z.number().min(0.1).max(1000).default(30),
  headerBranding: z.enum(SURFACE_BRANDING_KINDS).default("print"),

  lettersKind: z.enum(LETTERS_KINDS).default("none"),
  lettersMaterialId: z.string().max(80).default("acrylic-opal-4"),
  lettersWidthCm: z.number().min(5).max(1000).default(60),
  lettersHeightCm: z.number().min(5).max(300).default(20),
  lettersCount: z.number().int().min(1).max(100).default(8),
  lettersLit: z.boolean().default(false),
  lettersStandoffs: z.boolean().default(false),

  // Printing & branding media + optional extra area
  printEnabled: z.boolean().default(true),
  printType: z.enum(PRINT_TYPES).default("vinyl_laminated"),
  printFaces: printFacesSchema.default({ header: true, sides: true, back: false, front: false, shelves: false }),
  printExtraM2: z.number().min(0).max(500).default(0),

  // Lighting & electrical
  ledUnderShelves: z.boolean().default(false),
  ledHeader: z.boolean().default(false),
  ledFloorIndirect: z.boolean().default(false),
  ledExtraMeters: z.number().min(0).max(500).default(0),
  ledProfileKind: z.enum(LED_PROFILE_KINDS).default("surface"),
  neonMeters: z.number().min(0).max(200).default(0),
  spotlightCount: z.number().int().min(0).max(100).default(0),
  t5TubeCount: z.number().int().min(0).max(100).default(0),
  includeDimmer: z.boolean().default(false),
  powerStripCount: z.number().int().min(0).max(20).default(0),
  includeBreaker: z.boolean().default(false),

  // Screens, floor, counter & metal extras
  tvCount: z.number().int().min(0).max(20).default(0),
  floorEnabled: z.boolean().default(false),
  floorKind: z.enum(FLOOR_KINDS).default("raised_platform"),
  floorElevationCm: z.number().min(2).max(50).default(10),
  footrailMeters: z.number().min(0).max(50).default(0),
  footrailMount: z.enum(FOOTRAIL_MOUNT_KINDS).default("attached"),
  steelFrameKg: z.number().min(0).max(5000).default(0),
  plexiTopBox: z.boolean().default(false),

  // Extra custom board cut pieces (cm)
  customPieces: z.array(manualCustomPieceSchema).max(60).default([]),

  // Checklist steps confirmed by the estimator for this item
  answeredSteps: z.array(z.string().max(40)).max(20).default([]),
});
export type ManualItemConfig = z.infer<typeof manualItemConfigSchema>;

export const manualQuoteConfigSchema = z.object({
  version: z.literal(1),
  items: z.array(manualItemConfigSchema).min(1).max(20),

  // Job-wide hardware & consumables
  hardwarePack: z.enum(HARDWARE_PACKS).default("standard"),

  // Workshop labor (hours)
  laborAuto: z.boolean().default(true),
  workshopHours: z.number().min(0).max(2000).default(0),
  paintHours: z.number().min(0).max(2000).default(0),
  cncHours: z.number().min(0).max(500).default(0),
  laserHours: z.number().min(0).max(500).default(0),
  artworkHours: z.number().min(0).max(500).default(0),

  // Job-wide wrapping, delivery & installation
  wrappingRolls: z.number().int().min(0).max(100).default(1),
  bubbleWrapRolls: z.number().int().min(0).max(100).default(0),
  packagingSets: z.number().int().min(0).max(100).default(0),
  siteVisitCount: z.number().int().min(0).max(50).default(0),
  deliveryZone: z.enum(DELIVERY_ZONES).default("beirut"),
  deliveryCity: z.string().max(80).default(""),
  /** Optional custom delivery rate per trip in cents (overrides Price Book log-transport when set). */
  deliveryCustomPriceCents: z.number().int().min(0).max(100_000_000).optional(),
  transportTrips: z.number().int().min(0).max(50).default(1),
  /** Working days upon quotation approval (default 15 days). */
  productionDays: z.number().int().min(1).max(365).default(15),
  installHours: z.number().min(0).max(500).default(0),
  dismantleHours: z.number().min(0).max(500).default(0),
  electricianHours: z.number().min(0).max(500).default(0),

  // Whether the estimator confirmed the final Labor & Delivery step
  deliveryConfirmed: z.boolean().default(false),
});
export type ManualQuoteConfig = z.infer<typeof manualQuoteConfigSchema>;

export function readManualConfig(input: unknown): ManualQuoteConfig | null {
  if (!input || typeof input !== "object") return null;
  const parsed = manualQuoteConfigSchema.safeParse(input);
  return parsed.success ? parsed.data : null;
}

export function newManualId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

/** Progress summary across all required checklist steps for a quote. */
export function checklistProgress(config: ManualQuoteConfig, activeItem: ManualItemConfig) {
  const answered = new Set(activeItem.answeredSteps);
  const steps = ALL_CHECKLIST_STEPS.map((id) => ({
    id,
    label: CHECKLIST_STEP_LABEL[id],
    done: id === "delivery_labor" ? config.deliveryConfirmed : answered.has(id),
  }));
  const doneCount = steps.filter((s) => s.done).length;
  const totalCount = steps.length;
  const allItemsDone =
    config.deliveryConfirmed &&
    config.items.every((item) => ITEM_CHECKLIST_STEPS.every((step) => item.answeredSteps.includes(step)));
  const nextPending = steps.find((s) => !s.done)?.id ?? null;
  return { steps, doneCount, totalCount, allItemsDone, nextPending };
}

/** Derive the 4-option client header style from an item config. */
export function deriveHeaderStyle(item: ManualItemConfig): HeaderStyle {
  if (item.headerKind === "none") return "none";
  if (item.headerKind === "lightbox") return "lightbox";
  const has3D = item.headerBranding === "letters_3d" || item.headerBranding === "both" || item.lettersKind !== "none";
  if (has3D) {
    return item.lettersLit || item.ledHeader ? "shape_2d_lit" : "shape_2d";
  }
  return "vinyl";
}

/**
 * Pick the closest matching Price Book hook SKU from the guided hook choices
 * (Single/Double, With Polycarbonate/Price Tag, Size cm, and Back panel type).
 */
export function resolveHookItemId(
  style: HookStyleKind,
  polycarbonate: boolean,
  sizeCm: number,
  backKind: BackKind,
  availableIds?: Set<string>,
): string {
  const isWood = backKind === "mdf_6" || backKind === "same_board";
  const candidates: string[] = [];

  if (style === "double") {
    if (polycarbonate) {
      if (sizeCm <= 20) candidates.push("hook-double-15-tag-perforated", "hook-double-30-tag");
      else candidates.push("hook-double-30-tag", "hook-double-15-tag-perforated");
    } else {
      if (sizeCm <= 20) candidates.push("hook-double-20", "hook-double-25", "hook-double-15-tag-perforated");
      else if (sizeCm <= 25) candidates.push("hook-double-25", "hook-double-20", "hook-double-30-tag");
      else candidates.push("hook-double-30-tag", "hook-double-25", "hook-double-20");
    }
  } else {
    // Single hook
    if (polycarbonate) {
      if (isWood) candidates.push("hook-single-30-tag-board", "hook-double-15-tag-perforated", "hook-double-30-tag");
      else if (sizeCm <= 20) candidates.push("hook-double-15-tag-perforated", "hook-single-30-tag-board");
      else candidates.push("hook-single-30-tag-board", "hook-double-30-tag");
    } else if (sizeCm <= 12) {
      candidates.push("hook-metal-10", "hook-metal-15", "hook-single-15-perforated");
    } else if (sizeCm <= 17) {
      candidates.push(isWood ? "hook-metal-15" : "hook-single-15-perforated", "hook-metal-15", "hook-single-20-perforated");
    } else if (sizeCm <= 24) {
      candidates.push("hook-single-20-perforated", "hook-single-15-perforated", "hook-single-30");
    } else {
      candidates.push("hook-single-30", "hook-single-20-perforated", "hook-single-30-tag-board");
    }
  }

  if (availableIds && availableIds.size > 0) {
    for (const id of candidates) {
      if (availableIds.has(id)) return id;
    }
  }
  return candidates[0] ?? "hook-single-20-perforated";
}
