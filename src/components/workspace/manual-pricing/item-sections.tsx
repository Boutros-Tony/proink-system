"use client";

import {
  ArrowRight,
  Box,
  Check,
  ChevronDown,
  Columns2,
  Copy,
  Frame,
  Grid2x2,
  Layers,
  LayoutPanelTop,
  Lightbulb,
  Minus,
  Monitor,
  Paintbrush,
  Pin,
  Plug,
  Plus,
  Ruler,
  Search,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Truck,
  UserRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { ChatClient } from "@/components/workspace/client-picker";
import { CustomSelect, type SelectOption } from "@/components/workspace/manual-pricing/custom-select";
import {
  formatMaterialLabel,
  MaterialThicknessPicker,
  PartMaterialBar,
} from "@/components/workspace/manual-pricing/material-thickness-picker";
import {
  effectiveHeaderLettersKind,
  effectiveLettersKindForSide,
  effectiveSideLettersKind,
  hasAnyPrintOnItem,
  ledMetersForItem,
  printAreaM2ForItem,
  type SuggestedLabor,
} from "@/lib/manual-pricing/compile";
import {
  createDefaultSideConfig,
  deriveHeaderStyle,
  HOOK_SIZES_CM,
  LEBANON_CITIES,
  resolveHookItemId,
  type BackKind,
  type ChecklistStepId,
  type DeliveryZone,
  type DieCutKind,
  type DoorLatchKind,
  type FootrailMountKind,
  type HardwarePack,
  type HeaderStyle,
  type HookStyleKind,
  type LedProfileKind,
  type LettersKind,
  type ManualItemConfig,
  type ManualQuoteConfig,
  type ManualSideConfig,
  type PlinthKind,
  type PrintType,
  type ShelfEdgeKind,
  type SurfaceBrandingKind,
} from "@/lib/manual-pricing/schema";
import {
  addClient,
  DEFAULT_CLIENT_MARGIN,
  findClientByName,
  getClients,
  getServerClients,
  subscribeClients,
  type Client,
} from "@/lib/studio/clients";
import { formatPrice } from "@/lib/studio/permissions";
import { useCanReadPrices } from "@/lib/studio/use-access";
import type { PriceBook } from "@/lib/systems/materials";

export type DeckCardId =
  | "basics_client"
  | "basics_size"
  | "basics_material"
  | "sides_mode"
  | "sides_shared_cut"
  | "sides_shared_brand"
  | "sides_shared_letters"
  | "sides_shared_finish"
  | "sides_left_cut"
  | "sides_left_brand"
  | "sides_left_letters"
  | "sides_left_finish"
  | "sides_right_cut"
  | "sides_right_brand"
  | "sides_right_letters"
  | "sides_right_finish"
  | "back_type"
  | "back_brand"
  | "header_style"
  | "header_dims"
  | "header_letters"
  | "shelves_count"
  | "shelves_edge"
  | "shelves_led"
  | "hooks_count"
  | "hooks_style"
  | "hooks_size"
  | "base_plinth"
  | "base_footrail"
  | "base_storage"
  | "base_front_brand"
  | "extras_print"
  | "extras_pick"
  | "delivery_zone"
  | "delivery_days"
  | "delivery_install"
  | "delivery_hardware";

export type DeckCardDescriptor = {
  id: DeckCardId;
  section: ChecklistStepId;
  eyebrow: string;
  question: string;
  subtitle: string;
  /** True when the card needs an explicit Continue button (numeric / multi-select) rather than pure 1-tap auto-advance. */
  needsContinue?: boolean;
};

export const STEP_META: Record<ChecklistStepId, { icon: LucideIcon; title: string; shortTitle: string }> = {
  basics: { icon: Ruler, title: "Client & Basics", shortTitle: "Basics" },
  sides: { icon: Columns2, title: "Side Panels", shortTitle: "Sides" },
  back: { icon: Grid2x2, title: "Back Panel", shortTitle: "Back" },
  header: { icon: LayoutPanelTop, title: "Header", shortTitle: "Header" },
  shelves: { icon: Layers, title: "Shelves", shortTitle: "Shelves" },
  hooks: { icon: Pin, title: "Hooks", shortTitle: "Hooks" },
  base_storage: { icon: Box, title: "Base & Storage", shortTitle: "Base" },
  lighting_extras: { icon: Lightbulb, title: "Print & Extras", shortTitle: "Extras" },
  delivery_labor: { icon: Truck, title: "Delivery & Labor", shortTitle: "Delivery" },
};

const PRINT_MEDIA_OPTIONS: { value: PrintType; label: string; hint: string }[] = [
  { value: "vinyl_laminated", label: "Vinyl + Lamination", hint: "Standard shop finish" },
  { value: "vinyl_only", label: "Vinyl (No Lam.)", hint: "Short-term promo" },
  { value: "direct_plexi", label: "UV on Plexi", hint: "Rigid acrylic panel" },
  { value: "direct_pvc", label: "UV on PVC / Foam", hint: "Lightweight foamex" },
  { value: "backlit", label: "Backlit Film", hint: "Lightbox graphic" },
];

const BRANDING_OPTIONS: { value: SurfaceBrandingKind; label: string; hint: string }[] = [
  { value: "none", label: "Plain", hint: "No graphics" },
  { value: "print", label: "Vinyl Print", hint: "Printed surface" },
  { value: "letters_3d", label: "3D Letters", hint: "Cut / embossed logo" },
  { value: "both", label: "Print + 3D", hint: "Printed + raised logo" },
];

const QUICK_SIZES: { label: string; tag: string; w: number; d: number; h: number }[] = [
  { label: "60 × 40 × 170", tag: "Slim", w: 60, d: 40, h: 170 },
  { label: "100 × 50 × 200", tag: "Standard", w: 100, d: 50, h: 200 },
  { label: "120 × 60 × 100", tag: "Counter", w: 120, d: 60, h: 100 },
  { label: "300 × 300 × 300", tag: "Booth", w: 300, d: 300, h: 300 },
];

/** Builds the exact dynamic micro-step card sequence for an item so irrelevant questions are never shown. */
export function deckCardsForItem(item: ManualItemConfig, includeClient = false): DeckCardDescriptor[] {
  const cards: DeckCardDescriptor[] = [
    ...(includeClient
      ? [
          {
            id: "basics_client" as const,
            section: "basics" as const,
            eyebrow: "Client & Basics",
            question: "Who is this quote for?",
            subtitle: "Pick the client from the dropdown below, or type a new name to add them right away.",
            needsContinue: true,
          },
        ]
      : []),
    {
      id: "basics_size",
      section: "basics",
      eyebrow: "Client & Basics",
      question: "What are the dimensions?",
      subtitle: "Enter Width, Depth, and Height in centimeters, or tap a standard footprint.",
      needsContinue: true,
    },
    {
      id: "basics_material",
      section: "basics",
      eyebrow: "Client & Basics",
      question: "What is the main board material?",
      subtitle: "Pick a material and tap its thickness to continue automatically.",
    },
    {
      id: "sides_mode",
      section: "sides",
      eyebrow: "Side Panels",
      question: "Does this stand have side panels?",
      subtitle: "Keep both identical or customize Left Side and Right Side independently.",
    },
  ];

  // Dynamic Sides sub-cards
  if (item.sidesSplit) {
    cards.push({
      id: "sides_left_cut",
      section: "sides",
      eyebrow: "Side Panels · Left Side",
      question: "How is the left side cut?",
      subtitle: "Choose the left panel cutting style, or turn the left side off.",
    });
    if (item.leftSide?.enabled) {
      cards.push({
        id: "sides_left_brand",
        section: "sides",
        eyebrow: "Side Panels · Left Side",
        question: "Any branding on the left side?",
        subtitle: "Pick plain, vinyl print, 3D letters, or both.",
      });
      if (item.leftSide.branding === "letters_3d" || item.leftSide.branding === "both") {
        cards.push({
          id: "sides_left_letters",
          section: "sides",
          eyebrow: "Side Panels · Left Side",
          question: "Left side 3D letters details",
          subtitle: "Set letter style, logo dimensions, and lighting or standoffs.",
          needsContinue: true,
        });
      }
      cards.push({
        id: "sides_left_finish",
        section: "sides",
        eyebrow: "Side Panels · Left Side",
        question: "Plexi overlay or LED on the left side?",
        subtitle: "One tap to confirm left side plexi and lighting.",
      });
    }

    cards.push({
      id: "sides_right_cut",
      section: "sides",
      eyebrow: "Side Panels · Right Side",
      question: "How is the right side cut?",
      subtitle: "Customize the right side alone, or copy your left side setup in one click.",
    });
    if (item.rightSide?.enabled) {
      cards.push({
        id: "sides_right_brand",
        section: "sides",
        eyebrow: "Side Panels · Right Side",
        question: "Any branding on the right side?",
        subtitle: "Pick plain, vinyl print, 3D letters, or both.",
      });
      if (item.rightSide.branding === "letters_3d" || item.rightSide.branding === "both") {
        cards.push({
          id: "sides_right_letters",
          section: "sides",
          eyebrow: "Side Panels · Right Side",
          question: "Right side 3D letters details",
          subtitle: "Set letter style, logo dimensions, and lighting or standoffs.",
          needsContinue: true,
        });
      }
      cards.push({
        id: "sides_right_finish",
        section: "sides",
        eyebrow: "Side Panels · Right Side",
        question: "Plexi overlay or LED on the right side?",
        subtitle: "One tap to confirm right side plexi and lighting.",
      });
    }
  } else if (item.sideCount > 0) {
    const label = item.sideCount === 1 ? "Side Panel" : "Both Sides";
    cards.push({
      id: "sides_shared_cut",
      section: "sides",
      eyebrow: `Side Panels · ${label}`,
      question: "How are the side panels cut?",
      subtitle: "Standard straight saw cut, CNC curved die-cut, or laser cut.",
    });
    cards.push({
      id: "sides_shared_brand",
      section: "sides",
      eyebrow: `Side Panels · ${label}`,
      question: "Any branding on the sides?",
      subtitle: "Pick plain, vinyl print, 3D letters, or both.",
    });
    if (item.sideBranding === "letters_3d" || item.sideBranding === "both") {
      cards.push({
        id: "sides_shared_letters",
        section: "sides",
        eyebrow: `Side Panels · ${label}`,
        question: "Side 3D letters details",
        subtitle: "Set letter style, logo dimensions, and lighting or standoffs.",
        needsContinue: true,
      });
    }
    cards.push({
      id: "sides_shared_finish",
      section: "sides",
      eyebrow: `Side Panels · ${label}`,
      question: "Plexi overlay or LED lighting on the sides?",
      subtitle: "One tap to confirm side plexi and lighting.",
    });
  }

  // Back Panel
  cards.push({
    id: "back_type",
    section: "back",
    eyebrow: "Back Panel",
    question: "What kind of back panel?",
    subtitle: "Perforated metal unlocks display hooks; open back skips straight to Header.",
  });
  if (item.backKind !== "none") {
    cards.push({
      id: "back_brand",
      section: "back",
      eyebrow: "Back Panel",
      question: "Any branding on the back panel?",
      subtitle: "Pick plain, vinyl print, 3D letters, or both.",
    });
  }

  // Header
  cards.push({
    id: "header_style",
    section: "header",
    eyebrow: "Header / Topper",
    question: "Is there a top header or logo sign?",
    subtitle: "Tap No Header to skip straight to Shelves.",
  });
  if (item.headerKind !== "none") {
    cards.push({
      id: "header_dims",
      section: "header",
      eyebrow: "Header / Topper",
      question: "What are the header dimensions?",
      subtitle: "Tap a common height or adjust Width, Depth, and Height in cm.",
      needsContinue: true,
    });
    if (item.headerBranding === "letters_3d" || item.headerBranding === "both") {
      cards.push({
        id: "header_letters",
        section: "header",
        eyebrow: "Header / Topper",
        question: "Header 2D / 3D letters details",
        subtitle: "Set letter fabrication, sheet material, dimensions, and standoffs.",
        needsContinue: true,
      });
    }
  }

  // Shelves
  cards.push({
    id: "shelves_count",
    section: "shelves",
    eyebrow: "Shelves",
    question: "How many shelves does this stand have?",
    subtitle: "Tap No Shelves to skip, or tap the number of tiers.",
  });
  if (item.shelfCount > 0) {
    cards.push({
      id: "shelves_edge",
      section: "shelves",
      eyebrow: "Shelves",
      question: "What goes on the front edge of each shelf?",
      subtitle: "Pick a plain edge or choose the price-strip / plexi pocket finish.",
    });
    cards.push({
      id: "shelves_led",
      section: "shelves",
      eyebrow: "Shelves",
      question: "Add under-shelf LED strip lighting?",
      subtitle: "One tap to confirm shelf lighting (and optional front strip printing).",
    });
  }

  // Hooks (ONLY when Back = Perforated Metal)
  if (item.backKind === "metal_perforated") {
    cards.push({
      id: "hooks_count",
      section: "hooks",
      eyebrow: "Display Hooks",
      question: "How many display hooks?",
      subtitle: "Tap a quantity or choose No Hooks.",
    });
    if (item.hookCount > 0) {
      cards.push({
        id: "hooks_style",
        section: "hooks",
        eyebrow: "Display Hooks",
        question: "Hook style & price tag?",
        subtitle: "Choose single or double hook, with or without a polycarbonate tag.",
      });
      cards.push({
        id: "hooks_size",
        section: "hooks",
        eyebrow: "Display Hooks",
        question: "Hook length?",
        subtitle: "Tap the hook projection length in cm.",
      });
    }
  }

  // Base, Footrail & Storage
  cards.push({
    id: "base_plinth",
    section: "base_storage",
    eyebrow: "Base & Storage",
    question: "What type of base or plinth?",
    subtitle: "Choose flush plinth, setback toe-kick, levelling feet, wheels, or none.",
  });
  cards.push({
    id: "base_footrail",
    section: "base_storage",
    eyebrow: "Base & Storage",
    question: "Is there a stainless / metal footrail?",
    subtitle: "Tap No Footrail to move on, or choose how it mounts.",
  });
  cards.push({
    id: "base_storage",
    section: "base_storage",
    eyebrow: "Base & Storage",
    question: "Any closed storage doors or drawers?",
    subtitle: "Tap No Storage to skip, or add doors and drawers.",
  });
  cards.push({
    id: "base_front_brand",
    section: "base_storage",
    eyebrow: "Base & Storage",
    question: "Any branding on the front or footer?",
    subtitle: "Pick plain, vinyl print, 3D letters, or both.",
  });

  // Print & Extras
  if (hasAnyPrintOnItem(item)) {
    cards.push({
      id: "extras_print",
      section: "lighting_extras",
      eyebrow: "Print & Extras",
      question: "Which print media finish?",
      subtitle: `${printAreaM2ForItem(item)} m² total branded area across your stand.`,
    });
  }
  cards.push({
    id: "extras_pick",
    section: "lighting_extras",
    eyebrow: "Print & Extras",
    question: "Any extra lighting, screens, flooring, or power?",
    subtitle: "Select everything included, or tap None to move straight to Delivery.",
    needsContinue: true,
  });

  // Delivery & Labor
  cards.push({
    id: "delivery_zone",
    section: "delivery_labor",
    eyebrow: "Delivery & Labor",
    question: "Where is this stand delivered?",
    subtitle: "Choose Beirut or Out of Beirut.",
  });
  cards.push({
    id: "delivery_days",
    section: "delivery_labor",
    eyebrow: "Delivery & Labor",
    question: "Delivery time frame upon approval?",
    subtitle: "Tap standard production days or type a custom lead time.",
  });
  cards.push({
    id: "delivery_install",
    section: "delivery_labor",
    eyebrow: "Delivery & Labor",
    question: "Does this job need on-site installation?",
    subtitle: "Choose drop-off only or estimated installation hours.",
  });
  cards.push({
    id: "delivery_hardware",
    section: "delivery_labor",
    eyebrow: "Delivery & Labor",
    question: "Hardware & consumables pack?",
    subtitle: "Workshop labor is auto-estimated — tap a pack to finish your stand.",
  });

  return cards;
}

function brandingLabel(b: SurfaceBrandingKind) {
  return b === "both" ? "Print + 3D" : b === "letters_3d" ? "3D Letters" : b === "print" ? "Print" : "Plain";
}

function summarizeSingleSide(side: ManualSideConfig, item: ManualItemConfig, priceBook: PriceBook): string {
  if (!side.enabled) return "Off";
  const parts: string[] = [];
  if (side.material !== undefined) {
    parts.push(formatMaterialLabel(side.material, side.thicknessMm ?? item.bodyThicknessMm, side.materialId, priceBook));
  }
  if (side.dieCut !== "none") parts.push(`${side.dieCut.toUpperCase()} cut`);
  parts.push(brandingLabel(side.branding));
  if (side.plexi) parts.push("Plexi");
  if (side.lighting) parts.push("LED");
  return parts.join(" · ");
}

export function summarizeStep(
  stepId: ChecklistStepId,
  item: ManualItemConfig,
  config: ManualQuoteConfig,
  priceBook: PriceBook,
  clientName?: string,
): string {
  const effectiveSideMat = item.sideMaterial ?? item.bodyMaterial;
  const effectiveSideT = item.sideThicknessMm ?? item.bodyThicknessMm;
  const effectiveSideMatId =
    item.sideMaterial !== undefined ? item.sideMaterialId : item.sideMaterialId ?? item.bodyMaterialId;
  const sideMatSummary = formatMaterialLabel(effectiveSideMat, effectiveSideT, effectiveSideMatId, priceBook);

  const effectiveBackMat = item.backMaterial ?? item.bodyMaterial;
  const effectiveBackT = item.backThicknessMm ?? item.bodyThicknessMm;
  const effectiveBackMatId =
    item.backMaterial !== undefined ? item.backMaterialId : item.backMaterialId ?? item.bodyMaterialId;
  const backMatSummary = formatMaterialLabel(effectiveBackMat, effectiveBackT, effectiveBackMatId, priceBook);

  const effectiveHeaderMat = item.headerMaterial ?? item.bodyMaterial;
  const effectiveHeaderT = item.headerThicknessMm ?? item.bodyThicknessMm;
  const effectiveHeaderMatId =
    item.headerMaterial !== undefined ? item.headerMaterialId : item.headerMaterialId ?? item.bodyMaterialId;
  const headerMatSummary = formatMaterialLabel(effectiveHeaderMat, effectiveHeaderT, effectiveHeaderMatId, priceBook);

  const shelfMatSummary = formatMaterialLabel(item.shelfMaterial, item.shelfThicknessMm, item.shelfMaterialId, priceBook);
  const bodyMatSummary = item.includeBody
    ? formatMaterialLabel(item.bodyMaterial, item.bodyThicknessMm, item.bodyMaterialId, priceBook)
    : "No main carcass";

  switch (stepId) {
    case "basics":
      return `${clientName?.trim() ? `${clientName.trim()} · ` : ""}${item.widthCm} × ${item.depthCm} × ${item.heightCm} cm · ${bodyMatSummary}`;
    case "sides": {
      if (item.sidesSplit && (item.leftSide || item.rightSide)) {
        const lText = item.leftSide ? summarizeSingleSide(item.leftSide, item, priceBook) : "Off";
        const rText = item.rightSide ? summarizeSingleSide(item.rightSide, item, priceBook) : "Off";
        return `Left: ${lText} · Right: ${rText}`;
      }
      if (item.sideCount === 0) return "No side panels";
      const effectiveDieCut: DieCutKind =
        item.sideDieCut !== "none" ? item.sideDieCut : item.shapedSides ? "cnc" : "none";
      return [
        `${item.sideCount} ${item.sideCount === 1 ? "side" : "sides"}`,
        sideMatSummary,
        item.sideBranding !== "none" ? brandingLabel(item.sideBranding) : "Plain",
        effectiveDieCut !== "none" ? `${effectiveDieCut.toUpperCase()} cut` : null,
        item.sidePlexi ? "Plexi" : null,
        item.sideLighting ? "LED" : null,
      ]
        .filter(Boolean)
        .join(" · ");
    }
    case "back":
      if (item.backKind === "none") return "Open / no back panel";
      return `${
        item.backKind === "mdf_6" ? "MDF 6 mm" : item.backKind === "same_board" ? backMatSummary : "Perforated metal"
      }${item.backBranding !== "none" ? ` · ${brandingLabel(item.backBranding)}` : ""}`;
    case "header": {
      const style = deriveHeaderStyle(item);
      if (style === "none") return "No header";
      const styleMap: Record<HeaderStyle, string> = {
        none: "No header",
        vinyl: "Vinyl print",
        shape_2d: "2D / 3D letters",
        shape_2d_lit: "2D / 3D + LED",
        lightbox: "Lightbox",
      };
      return `${styleMap[style]} · ${headerMatSummary} · ${item.headerWidthCm ?? item.widthCm}×${item.headerDepthCm}×${item.headerHeightCm} cm`;
    }
    case "shelves":
      if (item.shelfCount === 0) return "No shelves";
      return `${item.shelfCount} ${item.shelfCount === 1 ? "shelf" : "shelves"} · ${shelfMatSummary} (${item.shelfDepthCm} cm)${item.ledUnderShelves ? " · LED" : ""}`;
    case "hooks":
      if (item.backKind !== "metal_perforated") return "Skipped";
      if (item.hookCount === 0) return "No hooks";
      return `${item.hookCount} × ${item.hookStyle} ${item.hookSizeCm} cm${item.hookPolycarbonate ? " + polycarb" : ""}`;
    case "base_storage": {
      const parts: string[] = [];
      if (item.plinthKind !== "none") parts.push(`${item.plinthKind} ${item.plinthHeightCm} cm`);
      if (item.footrailMeters > 0) parts.push(`Footrail ${item.footrailMeters} m`);
      if (item.doorCount > 0) parts.push(`${item.doorCount} ${item.doorCount === 1 ? "door" : "doors"}`);
      if (item.drawerCount > 0) parts.push(`${item.drawerCount} ${item.drawerCount === 1 ? "drawer" : "drawers"}`);
      if (item.frontBranding !== "none") parts.push(`Front ${brandingLabel(item.frontBranding)}`);
      return parts.length > 0 ? parts.join(" · ") : "Open base, no footrail or storage";
    }
    case "lighting_extras": {
      const parts: string[] = [];
      const ledM = ledMetersForItem(item);
      const printM2 = printAreaM2ForItem(item);
      if (ledM > 0) parts.push(`${ledM} m LED`);
      if (item.spotlightCount > 0) parts.push(`${item.spotlightCount} spots`);
      if (item.t5TubeCount > 0) parts.push(`${item.t5TubeCount} T5`);
      if (item.neonMeters > 0) parts.push(`${item.neonMeters} m neon`);
      if (item.tvCount > 0) parts.push(`${item.tvCount} TV`);
      if (item.floorEnabled) parts.push(item.floorKind === "carpet" ? "Carpet" : `Floor +${item.floorElevationCm} cm`);
      if (item.steelFrameKg > 0) parts.push(`${item.steelFrameKg} kg steel`);
      if (item.plexiTopBox) parts.push("Plexi box");
      if (printM2 > 0) parts.push(`${printM2} m² print`);
      return parts.length > 0 ? parts.join(" · ") : "No extra lighting or tech";
    }
    case "delivery_labor": {
      const parts: string[] = [];
      parts.push(
        config.deliveryZone === "out_of_beirut"
          ? `Out of Beirut${config.deliveryCity ? ` (${config.deliveryCity.split(" (")[0]})` : ""}`
          : "Beirut",
      );
      parts.push(`${config.productionDays}d`);
      parts.push(config.installHours > 0 ? `${config.installHours}h install` : "Drop-off");
      return parts.join(" · ");
    }
  }
}

/* --- Clean Monochrome Tactile Controls ----------------------------------------------------- */

function OptionCards<T extends string>({
  selected,
  options,
  onPick,
  columns,
  enableShortcuts = true,
}: {
  selected: T | null;
  options: { value: T; label: string; hint?: string; keyHint?: string }[];
  onPick: (value: T) => void;
  columns?: 2 | 3 | 4 | 5;
  enableShortcuts?: boolean;
}) {
  useEffect(() => {
    if (!enableShortcuts) return;
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const idx = Number(event.key) - 1;
      if (Number.isInteger(idx) && idx >= 0 && idx < Math.min(5, options.length)) {
        event.preventDefault();
        onPick(options[idx].value);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enableShortcuts, options, onPick]);

  const layoutClass =
    columns === 5
      ? "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
      : columns === 4
        ? "grid grid-cols-2 gap-3 sm:grid-cols-4"
        : columns === 3
          ? "grid grid-cols-1 gap-3 sm:grid-cols-3"
          : columns === 2
            ? "grid grid-cols-1 gap-3 sm:grid-cols-2"
            : "flex flex-wrap gap-2.5";

  return (
    <div className={layoutClass}>
      {options.map((opt, idx) => {
        const active = selected !== null && opt.value === selected;
        const shortcut = opt.keyHint ?? (idx < 5 ? String(idx + 1) : undefined);
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onPick(opt.value)}
            className={`deck-card group relative flex min-h-[86px] flex-col justify-between p-4 text-left ${
              active
                ? "!border-accent !bg-accent-soft text-accent ring-1 ring-accent/25"
                : "text-ink"
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <span className="text-[14px] font-semibold leading-5">{opt.label}</span>
              {active ? (
                <span className="animate-level-pop flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent">
                  <Check size={11.5} strokeWidth={3} aria-hidden="true" />
                </span>
              ) : shortcut ? (
                <kbd className="hidden shrink-0 rounded-md border border-line bg-raised px-1.5 py-0.5 font-mono text-[10px] font-medium text-subtle transition-colors group-hover:border-accent-line group-hover:text-accent sm:inline-block">
                  {shortcut}
                </kbd>
              ) : null}
            </div>
            {opt.hint ? (
              <span className={`mt-2 block text-xs leading-4 ${active ? "text-accent/85" : "text-muted"}`}>
                {opt.hint}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function ToggleChip({
  label,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={checked}
      onClick={() => onChange(!checked)}
      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
        checked
          ? "border-accent bg-accent-soft text-accent"
          : "border-line bg-panel text-muted hover:border-line-strong hover:text-ink"
      }`}
    >
      <span
        className={`flex h-3.5 w-3.5 items-center justify-center rounded border text-[9px] font-bold ${
          checked ? "border-accent bg-accent text-on-accent" : "border-line-strong bg-bg text-transparent"
        }`}
      >
        <Check size={9} strokeWidth={3} aria-hidden="true" />
      </span>
      {label}
    </button>
  );
}

function NumberInput({
  label,
  value,
  unit,
  min = 0,
  max = 10000,
  placeholder,
  large = false,
  emptyWhenNull = false,
  onChange,
}: {
  label: string;
  value: number | null;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  large?: boolean;
  emptyWhenNull?: boolean;
  onChange: (next: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown =
    draft ?? (value !== null && Number.isFinite(value) ? String(value) : emptyWhenNull ? "" : "");

  const errorMessage = useMemo(() => {
    if (draft === null) return null;
    const trimmed = draft.trim().replace(",", ".");
    if (trimmed === "") return "Enter a value";
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return "Numbers only";
    if (parsed < min) return `Min ${min}${unit ? ` ${unit}` : ""}`;
    if (parsed > max) return `Max ${max}${unit ? ` ${unit}` : ""}`;
    return null;
  }, [draft, min, max, unit]);

  function handleBlur() {
    if (draft === null) return;
    const trimmed = draft.trim().replace(",", ".");
    if (trimmed === "") {
      if (emptyWhenNull) setDraft(null);
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
      if (parsed !== value) onChange(parsed);
      setDraft(null);
    }
  }

  return (
    <label className="block text-xs font-medium text-muted">
      {label ? <span>{label}</span> : null}
      <div className={`relative flex items-center ${label ? "mt-1.5" : ""}`}>
        <input
          type="text"
          inputMode="decimal"
          value={shown}
          placeholder={placeholder}
          onFocus={(event) => {
            if (draft === null) setDraft(value !== null && Number.isFinite(value) ? String(value) : "");
            event.currentTarget.select();
          }}
          onChange={(event) => {
            const raw = event.target.value;
            setDraft(raw);
            const normalized = raw.trim().replace(",", ".");
            if (normalized === "" || normalized.endsWith(".")) return;
            const parsed = Number(normalized);
            if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
              onChange(parsed);
            }
          }}
          onBlur={handleBlur}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            else if (event.key === "Escape") {
              setDraft(null);
              event.currentTarget.blur();
            }
          }}
          className={`field pr-10 font-mono tabular-nums ${
            large ? "rounded-2xl py-3.5 text-xl font-semibold" : "py-2 text-[13px]"
          } ${errorMessage ? "border-danger text-danger focus:border-danger" : ""}`}
        />
        {unit ? (
          <span className="pointer-events-none absolute right-3.5 font-mono text-xs text-subtle">
            {unit}
          </span>
        ) : null}
      </div>
      {errorMessage ? <span className="mt-1 block text-[11px] text-danger">{errorMessage}</span> : null}
    </label>
  );
}

function Stepper({
  label,
  value,
  min = 0,
  max = 500,
  step = 1,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  onChange: (next: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-panel px-3.5 py-2.5 shadow-soft">
      <span className="text-xs font-medium text-ink">{label}</span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={value <= min}
          aria-label={`Decrease ${label}`}
          onClick={() => onChange(Math.max(min, Math.round((value - step) * 100) / 100))}
          className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-bg text-muted hover:border-line-strong hover:text-ink disabled:opacity-35"
        >
          <Minus size={12} strokeWidth={2.4} aria-hidden="true" />
        </button>
        <span className="min-w-[2.5rem] text-center font-mono text-xs font-semibold text-ink tabular-nums">
          {value}
          {unit ? <span className="ml-0.5 text-[10px] font-normal text-muted">{unit}</span> : null}
        </span>
        <button
          type="button"
          disabled={value >= max}
          aria-label={`Increase ${label}`}
          onClick={() => onChange(Math.min(max, Math.round((value + step) * 100) / 100))}
          className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-bg text-muted hover:border-line-strong hover:text-ink disabled:opacity-35"
        >
          <Plus size={12} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function OptionalOverridesBar({ children }: { children: ReactNode }) {
  return <div className="space-y-2 border-t border-line/70 pt-4">{children}</div>;
}

function LettersCardBody({
  kind,
  materialId,
  widthCm,
  heightCm,
  count,
  lit,
  standoffs,
  sheetOptions,
  onChange,
}: {
  kind: LettersKind;
  materialId: string;
  widthCm: number;
  heightCm: number;
  count: number;
  lit: boolean;
  standoffs: boolean;
  sheetOptions: SelectOption[];
  onChange: (patch: {
    kind?: LettersKind;
    materialId?: string;
    widthCm?: number;
    heightCm?: number;
    count?: number;
    lit?: boolean;
    standoffs?: boolean;
  }) => void;
}) {
  const safeKind: LettersKind = kind === "none" ? "flat_cut" : kind;
  return (
    <div className="space-y-4">
      <OptionCards<LettersKind>
        columns={3}
        selected={safeKind}
        onPick={(next) => onChange({ kind: next })}
        options={[
          { value: "flat_cut", label: "Flat-cut 3D", hint: "Laser or CNC cut sheet" },
          { value: "embossed_2d", label: "2D Embossed", hint: "Layered MDF + plexi" },
          { value: "built_up", label: "Built-up 3D", hint: "Hollow fabricated letters" },
        ]}
      />

      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-line bg-panel p-4 shadow-soft sm:grid-cols-2">
        <div className="grid grid-cols-3 gap-2">
          <NumberInput label="Logo W" value={widthCm} unit="cm" min={5} max={1000} onChange={(v) => onChange({ widthCm: v })} />
          <NumberInput label="Logo H" value={heightCm} unit="cm" min={5} max={300} onChange={(v) => onChange({ heightCm: v })} />
          <NumberInput label="Letters" value={count} unit="pcs" min={1} max={100} onChange={(v) => onChange({ count: Math.round(v) })} />
        </div>
        <div className="flex flex-col justify-between gap-2.5">
          {safeKind !== "built_up" ? (
            <div className="space-y-1">
              <span className="block text-[11px] font-medium text-muted">Letter sheet material</span>
              <CustomSelect
                compact
                ariaLabel="Letter sheet material"
                searchPlaceholder="Search acrylic, PVC, MDF…"
                value={materialId}
                options={sheetOptions}
                onChange={(next) => onChange({ materialId: next })}
              />
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <ToggleChip label="Backlit / halo LED" checked={lit} onChange={(v) => onChange({ lit: v })} />
            <ToggleChip label="Chrome standoffs" checked={standoffs} onChange={(v) => onChange({ standoffs: v })} />
          </div>
        </div>
      </div>
    </div>
  );
}

type ExtraTileId = "led" | "spots" | "tv" | "floor" | "steel" | "electrical";

function clientInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
}

function ClientQuestionCard({
  client,
  canReadPrices,
  pickedFlash,
  onSelectClient,
  onClearClient,
}: {
  client: ChatClient;
  canReadPrices: boolean;
  pickedFlash: string | null;
  onSelectClient: (next: ChatClient) => void;
  onClearClient: () => void;
}) {
  const clients = useSyncExternalStore(subscribeClients, getClients, getServerClients);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  const trimmed = query.trim();
  const matches = useMemo(() => {
    const needle = trimmed.toLowerCase();
    if (!needle) return clients;
    return clients.filter((c) => c.name.toLowerCase().includes(needle));
  }, [clients, trimmed]);

  const canCreate = trimmed.length > 0 && !findClientByName(trimmed);
  const optionCount = matches.length + (canCreate ? 1 : 0);
  const clampedActive = Math.min(activeIdx, Math.max(optionCount - 1, 0));

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    }
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function pickExisting(c: Client) {
    setOpen(false);
    setQuery("");
    onSelectClient({ id: c.id, name: c.name });
  }

  function createAndPick() {
    if (!trimmed) return;
    const created = addClient(trimmed);
    setOpen(false);
    setQuery("");
    onSelectClient({ id: created.id, name: created.name });
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) setOpen(true);
      if (optionCount > 0) {
        setActiveIdx((clampedActive + (event.key === "ArrowDown" ? 1 : -1) + optionCount) % optionCount);
      }
    } else if (event.key === "Enter") {
      if (open && optionCount > 0) {
        event.preventDefault();
        event.stopPropagation();
        if (clampedActive < matches.length) pickExisting(matches[clampedActive]);
        else if (canCreate) createAndPick();
      } else if (!open && canCreate) {
        event.preventDefault();
        event.stopPropagation();
        createAndPick();
      }
    } else if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        setQuery("");
      }
    }
  }

  const quickPickClients = useMemo(() => clients.slice(0, 6), [clients]);

  return (
    <div className="space-y-5">
      {/* Main Searchable Dropdown Combobox */}
      <div ref={rootRef} className="relative">
        <div
          onClick={() => {
            setOpen(true);
            inputRef.current?.focus();
          }}
          className={`flex cursor-text items-center gap-3 rounded-2xl border bg-panel px-4 py-3.5 shadow-soft transition-all ${
            open
              ? "border-accent ring-2 ring-accent/15"
              : client.name
                ? "border-accent-line hover:border-accent"
                : "border-line hover:border-line-strong"
          }`}
        >
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border text-xs font-semibold transition-colors ${
              client.name
                ? "border-accent-line bg-accent-soft text-accent"
                : "border-line bg-raised text-muted"
            }`}
          >
            {client.name ? clientInitials(client.name) : <UserRound size={17} strokeWidth={2} aria-hidden="true" />}
          </span>

          <div className="min-w-0 flex-1">
            <span className="block text-[10.5px] font-medium tracking-wide text-subtle uppercase">
              Client
            </span>
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-expanded={open}
              aria-controls={listId}
              aria-label="Choose client"
              value={open ? query : client.name}
              onFocus={() => setOpen(true)}
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIdx(0);
                if (!open) setOpen(true);
              }}
              onKeyDown={handleKeyDown}
              placeholder={client.name || "Select or search a client…"}
              className="mt-0.5 w-full bg-transparent text-base font-semibold text-ink outline-none placeholder:font-normal placeholder:text-subtle"
            />
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {client.name && !open ? (
              <button
                type="button"
                aria-label="Clear client"
                onClick={(e) => {
                  e.stopPropagation();
                  onClearClient();
                  setQuery("");
                  setOpen(true);
                  inputRef.current?.focus();
                }}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-subtle transition-colors hover:bg-raised hover:text-ink"
              >
                <X size={14} aria-hidden="true" />
              </button>
            ) : null}
            <button
              type="button"
              tabIndex={-1}
              aria-label={open ? "Close client list" : "Open client list"}
              onClick={(e) => {
                e.stopPropagation();
                setOpen((prev) => {
                  const next = !prev;
                  if (next) inputRef.current?.focus();
                  else setQuery("");
                  return next;
                });
              }}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink"
            >
              <ChevronDown
                size={16}
                className={`transition-transform duration-150 ${open ? "rotate-180 text-accent" : ""}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        {/* Dropdown Menu */}
        {open ? (
          <div
            id={listId}
            role="listbox"
            className="animate-pop absolute right-0 left-0 z-30 mt-2 max-h-72 overflow-y-auto rounded-2xl border border-line bg-panel p-1.5 shadow-pop"
          >
            {matches.length > 0 ? (
              matches.map((entry, idx) => {
                const isSelected = entry.id === client.id || entry.name === client.name;
                const isHighlighted = idx === clampedActive;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => pickExisting(entry)}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                      isSelected
                        ? "bg-accent-soft text-accent"
                        : isHighlighted
                          ? "bg-raised text-ink"
                          : "text-ink hover:bg-raised/70"
                    }`}
                  >
                    <span
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-[11px] font-semibold ${
                        isSelected
                          ? "border-accent-line bg-panel text-accent"
                          : "border-line bg-bg text-muted"
                      }`}
                    >
                      {clientInitials(entry.name)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{entry.name}</p>
                      {entry.locations.length > 0 ? (
                        <p className="truncate text-[11px] text-muted">
                          {entry.locations.length} {entry.locations.length === 1 ? "location" : "locations"}
                        </p>
                      ) : null}
                    </div>
                    {canReadPrices && entry.marginPercent !== DEFAULT_CLIENT_MARGIN ? (
                      <span className="shrink-0 rounded-md border border-line bg-bg px-1.5 py-0.5 font-mono text-[10.5px] text-muted tabular-nums">
                        {entry.marginPercent}%
                      </span>
                    ) : null}
                    {isSelected ? (
                      <Check size={15} strokeWidth={2.5} className="shrink-0 text-accent" aria-hidden="true" />
                    ) : null}
                  </button>
                );
              })
            ) : !canCreate ? (
              <div className="flex flex-col items-center justify-center px-4 py-6 text-center">
                <Search size={16} className="text-subtle" aria-hidden="true" />
                <p className="mt-2 text-xs font-medium text-ink">No clients yet</p>
                <p className="mt-0.5 text-[11px] text-muted">Type a client name above to add your first client.</p>
              </div>
            ) : null}

            {canCreate ? (
              <button
                type="button"
                role="option"
                aria-selected={clampedActive === matches.length}
                onMouseEnter={() => setActiveIdx(matches.length)}
                onClick={createAndPick}
                className={`mt-1 flex w-full items-center gap-3 rounded-xl border border-dashed border-accent-line px-3 py-2.5 text-left transition-colors ${
                  clampedActive === matches.length ? "bg-accent-soft text-accent" : "bg-bg text-ink hover:bg-accent-soft/60"
                }`}
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent text-on-accent">
                  <Plus size={15} strokeWidth={2.5} aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">Add &ldquo;{trimmed}&rdquo;</p>
                  <p className="text-[11px] text-muted">Save as a new client and continue</p>
                </div>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* 1-Tap Quick-Pick Clients (when clients exist in the shop) */}
      {quickPickClients.length > 0 ? (
        <div className="space-y-2.5">
          <span className="block text-[11px] font-medium text-subtle">Quick pick</span>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {quickPickClients.map((entry) => {
              const isSelected = entry.id === client.id || entry.name === client.name;
              const isFlashing = pickedFlash === `client:${entry.id}`;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => pickExisting(entry)}
                  className={`deck-card flex items-center gap-3 px-3.5 py-3 text-left ${
                    isSelected || isFlashing ? "!border-accent !bg-accent-soft text-accent" : ""
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-[11px] font-semibold ${
                      isSelected || isFlashing
                        ? "border-accent-line bg-panel text-accent"
                        : "border-line bg-raised text-muted"
                    }`}
                  >
                    {clientInitials(entry.name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-ink">{entry.name}</p>
                    {canReadPrices && entry.marginPercent !== DEFAULT_CLIENT_MARGIN ? (
                      <p className="mt-0.5 font-mono text-[10.5px] text-muted">{entry.marginPercent}% margin</p>
                    ) : entry.locations.length > 0 ? (
                      <p className="mt-0.5 truncate text-[10.5px] text-muted">
                        {entry.locations.length} {entry.locations.length === 1 ? "location" : "locations"}
                      </p>
                    ) : null}
                  </div>
                  {isSelected ? (
                    <Check size={14} strokeWidth={2.5} className="shrink-0 text-accent" aria-hidden="true" />
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* --- Micro-Step Card Renderer (1 Clean Question per Slide, 1-Tap Auto-Advance!) ------------ */

export function DeckCardView({
  card,
  alreadyAnswered,
  item,
  config,
  client,
  onClientChange,
  priceBook,
  suggestedLabor,
  onItemChange,
  onConfigChange,
  onAdvance,
  onReadyChange,
}: {
  card: DeckCardDescriptor;
  alreadyAnswered: boolean;
  item: ManualItemConfig;
  config: ManualQuoteConfig;
  client: ChatClient;
  onClientChange: (next: ChatClient) => void;
  priceBook: PriceBook;
  suggestedLabor: SuggestedLabor;
  onItemChange: (patch: Partial<ManualItemConfig>) => void;
  onConfigChange: (patch: Partial<ManualQuoteConfig>) => void;
  /** Advance to the next card (with optional item/config patch committed atomically). */
  onAdvance: (opts?: { itemPatch?: Partial<ManualItemConfig>; configPatch?: Partial<ManualQuoteConfig>; jumpAfterSection?: ChecklistStepId }) => void;
  onReadyChange: (ready: boolean, hint: string) => void;
}) {
  const canReadPrices = useCanReadPrices();
  const [pickedFlash, setPickedFlash] = useState<string | null>(null);

  // Brief 130ms highlight before smoothly sliding so the designer feels every tap land cleanly
  function tapAndSlide(
    flashKey: string,
    opts?: { itemPatch?: Partial<ManualItemConfig>; configPatch?: Partial<ManualQuoteConfig>; jumpAfterSection?: ChecklistStepId },
  ) {
    setPickedFlash(flashKey);
    window.setTimeout(() => {
      onAdvance(opts);
    }, 130);
  }

  // Local state for cards that require typing or multi-choice
  const [wPicked, setWPicked] = useState(alreadyAnswered);
  const [dPicked, setDPicked] = useState(alreadyAnswered);
  const [hPicked, setHPicked] = useState(alreadyAnswered);
  const [matPicked, setMatPicked] = useState(alreadyAnswered);
  const [customSideDimsOpen, setCustomSideDimsOpen] = useState(false);
  const [customShelfCountOpen, setCustomShelfCountOpen] = useState(false);
  const [customHookCountOpen, setCustomHookCountOpen] = useState(false);
  const [footrailMountChosen, setFootrailMountChosen] = useState<FootrailMountKind | null>(
    alreadyAnswered && item.footrailMeters > 0 ? item.footrailMount : null,
  );
  const [storageOpen, setStorageOpen] = useState(alreadyAnswered && (item.doorCount > 0 || item.drawerCount > 0));
  const [outOfBeirutOpen, setOutOfBeirutOpen] = useState(alreadyAnswered && config.deliveryZone === "out_of_beirut");
  const [customDaysOpen, setCustomDaysOpen] = useState(false);
  const [customInstallOpen, setCustomInstallOpen] = useState(false);
  const [advancedLogisticsOpen, setAdvancedLogisticsOpen] = useState(!config.laborAuto);
  const [activeExtraTile, setActiveExtraTile] = useState<ExtraTileId | null>(null);
  const [plexiSheetSelectOpen, setPlexiSheetSelectOpen] = useState(false);
  const [hookSkuOpen, setHookSkuOpen] = useState(false);

  const ledM = ledMetersForItem(item);
  const hasAnyExtraSelected =
    ledM > 0 ||
    item.includeDimmer ||
    item.spotlightCount > 0 ||
    item.t5TubeCount > 0 ||
    item.neonMeters > 0 ||
    item.tvCount > 0 ||
    item.floorEnabled ||
    item.steelFrameKg > 0 ||
    item.plexiTopBox ||
    item.powerStripCount > 0 ||
    item.includeBreaker ||
    item.printExtraM2 > 0;

  // Report readiness for cards that have a Continue button
  useEffect(() => {
    switch (card.id) {
      case "basics_client": {
        const ready = Boolean(client.name.trim());
        onReadyChange(ready, ready ? "" : "Select or add a client to continue");
        break;
      }
      case "basics_size": {
        const ready = wPicked && dPicked && hPicked;
        onReadyChange(ready, ready ? "" : "Enter Width, Depth & Height");
        break;
      }
      case "extras_pick": {
        onReadyChange(hasAnyExtraSelected || alreadyAnswered, hasAnyExtraSelected ? "" : "Select extras or tap None");
        break;
      }
      case "sides_shared_letters":
      case "sides_left_letters":
      case "sides_right_letters":
      case "header_dims":
      case "header_letters": {
        onReadyChange(true, "");
        break;
      }
      default: {
        onReadyChange(alreadyAnswered || Boolean(pickedFlash), "Tap an option above");
        break;
      }
    }
  }, [card.id, client.name, wPicked, dPicked, hPicked, hasAnyExtraSelected, alreadyAnswered, pickedFlash, onReadyChange]);

  const hookOptions = useMemo<SelectOption[]>(() => {
    const hooks = priceBook.items.filter((entry) => entry.id.startsWith("hook-"));
    return hooks.map((entry) => ({
      value: entry.id,
      label: entry.name,
      badge: canReadPrices ? `${formatPrice(entry.priceCents, true)}/${entry.unit}` : undefined,
    }));
  }, [priceBook.items, canReadPrices]);

  const slideOptions = useMemo<SelectOption[]>(() => {
    const slides = priceBook.items.filter((entry) => entry.id.startsWith("slide-"));
    return slides.map((entry) => ({
      value: entry.id,
      label: entry.name,
      badge: canReadPrices ? `${formatPrice(entry.priceCents, true)}/${entry.unit}` : undefined,
    }));
  }, [priceBook.items, canReadPrices]);

  const letterSheetOptions = useMemo<SelectOption[]>(() => {
    const sheets = priceBook.materials.filter(
      (mat) => mat.id.startsWith("acrylic-") || mat.id.startsWith("pvc-") || mat.id.startsWith("mdf-"),
    );
    return sheets.map((mat) => ({
      value: mat.id,
      label: mat.name,
      hint:
        mat.boardWidthMm && mat.boardHeightMm
          ? `${Math.round(mat.boardWidthMm / 10)} × ${Math.round(mat.boardHeightMm / 10)} cm`
          : undefined,
      badge: canReadPrices ? `${formatPrice(mat.priceCents, true)}/${mat.unit}` : undefined,
    }));
  }, [priceBook.materials, canReadPrices]);

  const plexiSheetOptions = useMemo<SelectOption[]>(() => {
    const sheets = priceBook.materials.filter(
      (mat) => mat.id.startsWith("acrylic-") || mat.id.startsWith("polycarbonate-"),
    );
    return sheets.map((mat) => ({
      value: mat.id,
      label: mat.name,
      hint:
        mat.boardWidthMm && mat.boardHeightMm
          ? `${Math.round(mat.boardWidthMm / 10)} × ${Math.round(mat.boardHeightMm / 10)} cm`
          : undefined,
      badge: canReadPrices ? `${formatPrice(mat.priceCents, true)}/${mat.unit}` : undefined,
    }));
  }, [priceBook.materials, canReadPrices]);

  const hookAvailableIds = useMemo(
    () => new Set(priceBook.items.filter((entry) => entry.id.startsWith("hook-")).map((entry) => entry.id)),
    [priceBook.items],
  );

  const cityOptions = useMemo<SelectOption[]>(
    () => LEBANON_CITIES.map((city) => ({ value: city, label: city })),
    [],
  );

  const defaultTransportCents = useMemo(
    () => priceBook.items.find((entry) => entry.id === "log-transport")?.priceCents ?? 8500,
    [priceBook.items],
  );

  const standMaterialLabel = item.includeBody
    ? formatMaterialLabel(item.bodyMaterial, item.bodyThicknessMm, item.bodyMaterialId, priceBook)
    : "No main carcass";

  const defaultBodyH = Math.max(
    1,
    Math.round(
      (item.heightCm -
        (item.headerKind !== "none" && item.preset !== "booth" && item.preset !== "signage"
          ? item.headerHeightCm
          : 0)) *
        10,
    ) / 10,
  );

  const shelfMatchesStand =
    item.shelfMaterial === item.bodyMaterial &&
    item.shelfThicknessMm === item.bodyThicknessMm &&
    (item.shelfMaterialId ?? "") === (item.bodyMaterialId ?? "");

  function buildBrandingPatch(face: "sides" | "header" | "back" | "front", next: SurfaceBrandingKind): Partial<ManualItemConfig> {
    const wantsPrint = next === "print" || next === "both";
    const wants3D = next === "letters_3d" || next === "both";
    const nextFaces = { ...item.printFaces, [face]: wantsPrint };
    const anyFacePrint = Object.values(nextFaces).some(Boolean);
    if (face === "sides") {
      return {
        sideBranding: next,
        sideLettersKind: wants3D ? (item.sideLettersKind === "none" ? "flat_cut" : item.sideLettersKind) : "none",
        printFaces: nextFaces,
        printEnabled: anyFacePrint || item.printExtraM2 > 0,
      };
    }
    if (face === "header") {
      return {
        headerBranding: next,
        lettersKind: wants3D ? (item.lettersKind === "none" ? "flat_cut" : item.lettersKind) : "none",
        printFaces: nextFaces,
        printEnabled: anyFacePrint || item.printExtraM2 > 0,
      };
    }
    if (face === "back") {
      return {
        backBranding: next,
        printFaces: nextFaces,
        printEnabled: anyFacePrint || item.printExtraM2 > 0,
      };
    }
    return {
      frontBranding: next,
      printFaces: nextFaces,
      printEnabled: anyFacePrint || item.printExtraM2 > 0,
    };
  }

  function buildSplitSidePatch(which: "left" | "right", patch: Partial<ManualSideConfig>): Partial<ManualItemConfig> {
    const curLeft = item.leftSide ?? createDefaultSideConfig({ enabled: true });
    const curRight = item.rightSide ?? createDefaultSideConfig({ enabled: true });
    const nextLeft = which === "left" ? { ...curLeft, ...patch } : curLeft;
    const nextRight = which === "right" ? { ...curRight, ...patch } : curRight;
    const activeCount = (nextLeft.enabled ? 1 : 0) + (nextRight.enabled ? 1 : 0);
    const anySidePrint =
      (nextLeft.enabled && (nextLeft.branding === "print" || nextLeft.branding === "both")) ||
      (nextRight.enabled && (nextRight.branding === "print" || nextRight.branding === "both"));
    const nextFaces = { ...item.printFaces, sides: anySidePrint };
    return {
      sidesSplit: true,
      sideCount: activeCount,
      leftSide: nextLeft,
      rightSide: nextRight,
      printFaces: nextFaces,
      printEnabled: Object.values(nextFaces).some(Boolean) || item.printExtraM2 > 0,
    };
  }

  /* ---- 1.0 CLIENT PICKER (First question on Quote) --------------------------------------- */
  if (card.id === "basics_client") {
    return (
      <ClientQuestionCard
        client={client}
        canReadPrices={canReadPrices}
        pickedFlash={pickedFlash}
        onSelectClient={(next) => {
          onClientChange(next);
          tapAndSlide(`client:${next.id ?? next.name}`);
        }}
        onClearClient={() => onClientChange({ id: null, name: "" })}
      />
    );
  }

  /* ---- 1A. STAND DIMENSIONS -------------------------------------------------------------- */
  if (card.id === "basics_size") {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <NumberInput
            large
            emptyWhenNull
            placeholder="e.g. 100"
            label="Width (W)"
            value={wPicked ? item.widthCm : null}
            unit="cm"
            min={0.1}
            max={10000}
            onChange={(v) => {
              setWPicked(true);
              onItemChange({ widthCm: v });
            }}
          />
          <NumberInput
            large
            emptyWhenNull
            placeholder="e.g. 50"
            label="Depth (D)"
            value={dPicked ? item.depthCm : null}
            unit="cm"
            min={0.1}
            max={10000}
            onChange={(v) => {
              setDPicked(true);
              onItemChange({
                depthCm: v,
                ...(item.sideDepthCm !== undefined && item.sideDepthCm > v ? { sideDepthCm: v } : {}),
                ...(item.shelfDepthCm > v ? { shelfDepthCm: v } : {}),
              });
            }}
          />
          <NumberInput
            large
            emptyWhenNull
            placeholder="e.g. 200"
            label="Height (H)"
            value={hPicked ? item.heightCm : null}
            unit="cm"
            min={0.1}
            max={10000}
            onChange={(v) => {
              setHPicked(true);
              onItemChange({
                heightCm: v,
                ...(item.sideHeightCm !== undefined && item.sideHeightCm > v ? { sideHeightCm: v } : {}),
              });
            }}
          />
        </div>

        <div className="space-y-2">
          <span className="block text-[11px] font-medium text-subtle">Or tap a common footprint</span>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {QUICK_SIZES.map((sz) => (
              <button
                key={sz.label}
                type="button"
                onClick={() => {
                  setWPicked(true);
                  setDPicked(true);
                  setHPicked(true);
                  tapAndSlide(sz.label, {
                    itemPatch: {
                      widthCm: sz.w,
                      depthCm: sz.d,
                      heightCm: sz.h,
                      shelfDepthCm: Math.max(10, sz.d - 5),
                    },
                  });
                }}
                className={`deck-card flex flex-col items-start px-3.5 py-3 text-left ${
                  pickedFlash === sz.label ? "!border-accent !bg-accent-soft text-accent" : ""
                }`}
              >
                <span className="font-mono text-xs font-semibold text-ink">{sz.label} cm</span>
                <span className="mt-0.5 text-[11px] text-muted">{sz.tag}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  /* ---- 1B. PRIMARY MATERIAL -------------------------------------------------------------- */
  if (card.id === "basics_material") {
    return (
      <div className="space-y-4">
        <MaterialThicknessPicker
          priceBook={priceBook}
          material={item.bodyMaterial}
          materialId={item.bodyMaterialId}
          thicknessMm={item.bodyThicknessMm}
          active={matPicked && item.includeBody}
          onSelect={(next) => {
            const wasAlreadyFamily = matPicked && item.includeBody && item.bodyMaterial === next.material;
            setMatPicked(true);
            const patch: Partial<ManualItemConfig> = {
              includeBody: true,
              includeTop: true,
              includeBase: true,
              bodyMaterial: next.material,
              bodyMaterialId: next.materialId,
              bodyThicknessMm: next.thicknessMm,
              ...(shelfMatchesStand
                ? {
                    shelfMaterial: next.material,
                    shelfMaterialId: next.materialId,
                    shelfThicknessMm: next.thicknessMm,
                  }
                : {}),
            };
            // Picking a thickness (or picking a Price Book sheet) advances smoothly!
            if (wasAlreadyFamily || next.materialId) {
              onItemChange(patch);
              if (wasAlreadyFamily) {
                tapAndSlide(`${next.material}-${next.thicknessMm}`, { itemPatch: patch });
              }
            } else {
              onItemChange(patch);
            }
          }}
          extraActions={
            <button
              type="button"
              onClick={() => {
                setMatPicked(true);
                tapAndSlide("no-body", {
                  itemPatch: { includeBody: false, includeTop: false, includeBase: false },
                });
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                matPicked && !item.includeBody
                  ? "border-accent bg-accent-soft text-accent"
                  : "border-line bg-panel text-muted hover:border-line-strong hover:text-ink"
              }`}
            >
              No main carcass (dressing / sign)
            </button>
          }
        />

        {matPicked && item.includeBody ? (
          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={() => onAdvance()}
              className="btn btn-primary px-5 py-2.5 text-xs shadow-soft"
            >
              <span>Use {standMaterialLabel}</span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  /* ---- 2A. SIDES MODE -------------------------------------------------------------------- */
  if (card.id === "sides_mode") {
    const currentMode = alreadyAnswered
      ? item.sidesSplit
        ? "split"
        : item.sideCount === 0
          ? "none"
          : item.sideCount === 1
            ? "one"
            : "both_same"
      : null;
    return (
      <OptionCards
        columns={4}
        selected={pickedFlash ?? currentMode}
        onPick={(mode) => {
          if (mode === "none") {
            tapAndSlide("none", {
              itemPatch: {
                sidesSplit: false,
                leftSide: undefined,
                rightSide: undefined,
                sideCount: 0,
                sideBranding: "none",
                sideLettersKind: "none",
                sidePlexi: false,
                sideLighting: false,
              },
              jumpAfterSection: "sides",
            });
          } else if (mode === "one") {
            tapAndSlide("one", {
              itemPatch: { sidesSplit: false, leftSide: undefined, rightSide: undefined, sideCount: 1 },
            });
          } else if (mode === "both_same") {
            tapAndSlide("both_same", {
              itemPatch: { sidesSplit: false, leftSide: undefined, rightSide: undefined, sideCount: 2 },
            });
          } else {
            const left = item.leftSide ?? createDefaultSideConfig({ enabled: true });
            const right = item.rightSide ?? createDefaultSideConfig({ enabled: true });
            tapAndSlide("split", {
              itemPatch: {
                sidesSplit: true,
                sideCount: (left.enabled ? 1 : 0) + (right.enabled ? 1 : 0),
                leftSide: left,
                rightSide: right,
              },
            });
          }
        }}
        options={[
          { value: "none", label: "No Sides", hint: "Open sides — skip ahead" },
          { value: "one", label: "1 Side Only", hint: "Single closed wall" },
          { value: "both_same", label: "Both Identical", hint: "Left & right the same" },
          { value: "split", label: "Left & Right Different", hint: "Customize each side alone" },
        ]}
      />
    );
  }

  /* ---- 2B. SHARED SIDES: CUT, BRANDING, LETTERS, FINISH ---------------------------------- */
  if (card.id === "sides_shared_cut") {
    const effDieCut: DieCutKind = item.sideDieCut !== "none" ? item.sideDieCut : item.shapedSides ? "cnc" : "none";
    const effD = Math.min(item.depthCm, item.sideDepthCm ?? item.depthCm);
    const effH = Math.min(item.heightCm, item.sideHeightCm ?? defaultBodyH);
    return (
      <div className="space-y-5">
        <OptionCards<DieCutKind>
          columns={3}
          selected={(pickedFlash as DieCutKind | null) ?? (alreadyAnswered ? effDieCut : null)}
          onPick={(next) => tapAndSlide(next, { itemPatch: { sideDieCut: next, shapedSides: next === "cnc" } })}
          options={[
            { value: "none", label: "Straight Cut", hint: "Standard panel saw" },
            { value: "cnc", label: "CNC Die-Cut", hint: "Curved or custom profile" },
            { value: "laser", label: "Laser Cut", hint: "Fine / thin acrylic or MDF" },
          ]}
        />

        <OptionalOverridesBar>
          <PartMaterialBar
            label="Sides material (optional override)"
            priceBook={priceBook}
            material={item.sideMaterial ?? item.bodyMaterial}
            materialId={item.sideMaterial !== undefined ? item.sideMaterialId : item.sideMaterialId ?? item.bodyMaterialId}
            thicknessMm={item.sideThicknessMm ?? item.bodyThicknessMm}
            isCustomOverride={item.sideMaterial !== undefined}
            standMaterialLabel={standMaterialLabel}
            onSelect={(next) =>
              onItemChange({ sideMaterial: next.material, sideMaterialId: next.materialId, sideThicknessMm: next.thicknessMm })
            }
            onResetToStand={() =>
              onItemChange({ sideMaterial: undefined, sideMaterialId: undefined, sideThicknessMm: undefined })
            }
          />
          <div className="rounded-xl border border-line bg-panel/60 px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted">
                Side dimensions: <strong className="font-mono text-ink">{effD} × {effH} cm</strong>
              </span>
              <button
                type="button"
                onClick={() => setCustomSideDimsOpen((v) => !v)}
                className="text-xs font-medium text-accent hover:underline"
              >
                {customSideDimsOpen ? "Hide" : "Custom D × H"}
              </button>
            </div>
            {customSideDimsOpen ? (
              <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                <NumberInput label={`Depth (max ${item.depthCm})`} value={effD} unit="cm" min={0.1} max={item.depthCm} onChange={(v) => onItemChange({ sideDepthCm: Math.min(item.depthCm, v) })} />
                <NumberInput label={`Height (max ${item.heightCm})`} value={effH} unit="cm" min={0.1} max={item.heightCm} onChange={(v) => onItemChange({ sideHeightCm: Math.min(item.heightCm, v) })} />
              </div>
            ) : null}
          </div>
        </OptionalOverridesBar>
      </div>
    );
  }

  if (card.id === "sides_shared_brand") {
    return (
      <OptionCards<SurfaceBrandingKind>
        columns={4}
        selected={(pickedFlash as SurfaceBrandingKind | null) ?? (alreadyAnswered ? item.sideBranding : null)}
        onPick={(next) => tapAndSlide(next, { itemPatch: buildBrandingPatch("sides", next) })}
        options={BRANDING_OPTIONS}
      />
    );
  }

  if (card.id === "sides_shared_letters") {
    return (
      <LettersCardBody
        kind={effectiveSideLettersKind(item)}
        materialId={item.sideLettersMaterialId}
        widthCm={item.sideLettersWidthCm}
        heightCm={item.sideLettersHeightCm}
        count={item.sideLettersCount}
        lit={item.sideLettersLit}
        standoffs={item.sideLettersStandoffs}
        sheetOptions={letterSheetOptions}
        onChange={(patch) =>
          onItemChange({
            ...(patch.kind !== undefined ? { sideLettersKind: patch.kind } : {}),
            ...(patch.materialId !== undefined ? { sideLettersMaterialId: patch.materialId } : {}),
            ...(patch.widthCm !== undefined ? { sideLettersWidthCm: patch.widthCm } : {}),
            ...(patch.heightCm !== undefined ? { sideLettersHeightCm: patch.heightCm } : {}),
            ...(patch.count !== undefined ? { sideLettersCount: patch.count } : {}),
            ...(patch.lit !== undefined ? { sideLettersLit: patch.lit } : {}),
            ...(patch.standoffs !== undefined ? { sideLettersStandoffs: patch.standoffs } : {}),
          })
        }
      />
    );
  }

  if (card.id === "sides_shared_finish") {
    const curCombo = alreadyAnswered
      ? item.sidePlexi && item.sideLighting
        ? "both"
        : item.sidePlexi
          ? "plexi"
          : item.sideLighting
            ? "led"
            : "none"
      : null;
    return (
      <div className="space-y-4">
        <OptionCards
          columns={4}
          selected={pickedFlash ?? curCombo}
          onPick={(combo) => {
            const sidePlexi = combo === "plexi" || combo === "both";
            const sideLighting = combo === "led" || combo === "both";
            tapAndSlide(combo, { itemPatch: { sidePlexi, sideLighting } });
          }}
          options={[
            { value: "none", label: "None", hint: "No plexi or LED" },
            { value: "plexi", label: "Plexi Panel", hint: "Clear / opal acrylic layer" },
            { value: "led", label: "LED Lighting", hint: "Illuminated side edges" },
            { value: "both", label: "Plexi + LED", hint: "Both plexi & lighting" },
          ]}
        />
        {plexiSheetOptions.length > 0 ? (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setPlexiSheetSelectOpen((v) => !v)}
              className="text-xs font-medium text-muted hover:text-accent"
            >
              {plexiSheetSelectOpen ? "Hide plexi sheet picker" : "Choose specific plexi sheet (default: Clear 2 mm)"}
            </button>
            {plexiSheetSelectOpen ? (
              <div className="mt-2 max-w-md">
                <CustomSelect
                  compact
                  ariaLabel="Side plexi sheet"
                  searchPlaceholder="Search clear / opal plexi…"
                  value={item.sidePlexiMaterialId}
                  options={plexiSheetOptions}
                  onChange={(nextId) => onItemChange({ sidePlexiMaterialId: nextId })}
                />
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  /* ---- 2C. INDEPENDENT LEFT SIDE & RIGHT SIDE CARDS -------------------------------------- */
  if (card.id === "sides_left_cut" || card.id === "sides_right_cut") {
    const which = card.id === "sides_left_cut" ? "left" : "right";
    const side = (which === "left" ? item.leftSide : item.rightSide) ?? createDefaultSideConfig({ enabled: true });
    const curVal = alreadyAnswered ? (side.enabled ? side.dieCut : "off") : null;
    const effD = Math.min(item.depthCm, side.depthCm ?? item.depthCm);
    const effH = Math.min(item.heightCm, side.heightCm ?? defaultBodyH);

    return (
      <div className="space-y-5">
        {which === "right" && item.leftSide ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-raised/45 px-4 py-2.5 text-xs">
            <span className="text-muted">
              Left side set to: <strong className="text-ink">{summarizeSingleSide(item.leftSide, item, priceBook)}</strong>
            </span>
            <button
              type="button"
              onClick={() => {
                const cloned = { ...item.leftSide! };
                tapAndSlide("copy-left", {
                  itemPatch: buildSplitSidePatch("right", cloned),
                  jumpAfterSection: "sides",
                });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-3 py-1 font-medium text-ink shadow-soft transition-colors hover:border-accent-line hover:text-accent"
            >
              <Copy size={12} aria-hidden="true" />
              Same as Left Side
            </button>
          </div>
        ) : null}

        <OptionCards
          columns={4}
          selected={pickedFlash ?? curVal}
          onPick={(choice) => {
            if (choice === "off") {
              tapAndSlide("off", { itemPatch: buildSplitSidePatch(which, { enabled: false }) });
            } else {
              tapAndSlide(choice, { itemPatch: buildSplitSidePatch(which, { enabled: true, dieCut: choice as DieCutKind }) });
            }
          }}
          options={[
            { value: "none", label: "Straight Cut", hint: "Standard panel saw" },
            { value: "cnc", label: "CNC Die-Cut", hint: "Curved / custom shape" },
            { value: "laser", label: "Laser Cut", hint: "Fine acrylic / thin" },
            { value: "off", label: `No ${which === "left" ? "Left" : "Right"} Side`, hint: "Leave this side open" },
          ]}
        />

        <OptionalOverridesBar>
          <PartMaterialBar
            label={`${which === "left" ? "Left" : "Right"} side material (optional override)`}
            priceBook={priceBook}
            material={side.material ?? item.bodyMaterial}
            materialId={side.material !== undefined ? side.materialId : side.materialId ?? item.bodyMaterialId}
            thicknessMm={side.thicknessMm ?? item.bodyThicknessMm}
            isCustomOverride={side.material !== undefined}
            standMaterialLabel={standMaterialLabel}
            onSelect={(next) =>
              onItemChange(buildSplitSidePatch(which, { material: next.material, materialId: next.materialId, thicknessMm: next.thicknessMm }))
            }
            onResetToStand={() =>
              onItemChange(buildSplitSidePatch(which, { material: undefined, materialId: undefined, thicknessMm: undefined }))
            }
          />
          <div className="rounded-xl border border-line bg-panel/60 px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted">
                {which === "left" ? "Left" : "Right"} side size: <strong className="font-mono text-ink">{effD} × {effH} cm</strong>
              </span>
              <button
                type="button"
                onClick={() => setCustomSideDimsOpen((v) => !v)}
                className="text-xs font-medium text-accent hover:underline"
              >
                {customSideDimsOpen ? "Hide" : "Custom D × H"}
              </button>
            </div>
            {customSideDimsOpen ? (
              <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                <NumberInput label={`Depth (max ${item.depthCm})`} value={effD} unit="cm" min={0.1} max={item.depthCm} onChange={(v) => onItemChange(buildSplitSidePatch(which, { depthCm: Math.min(item.depthCm, v) }))} />
                <NumberInput label={`Height (max ${item.heightCm})`} value={effH} unit="cm" min={0.1} max={item.heightCm} onChange={(v) => onItemChange(buildSplitSidePatch(which, { heightCm: Math.min(item.heightCm, v) }))} />
              </div>
            ) : null}
          </div>
        </OptionalOverridesBar>
      </div>
    );
  }

  if (card.id === "sides_left_brand" || card.id === "sides_right_brand") {
    const which = card.id === "sides_left_brand" ? "left" : "right";
    const side = (which === "left" ? item.leftSide : item.rightSide) ?? createDefaultSideConfig({ enabled: true });
    return (
      <OptionCards<SurfaceBrandingKind>
        columns={4}
        selected={(pickedFlash as SurfaceBrandingKind | null) ?? (alreadyAnswered ? side.branding : null)}
        onPick={(branding) => {
          const wants3D = branding === "letters_3d" || branding === "both";
          tapAndSlide(branding, {
            itemPatch: buildSplitSidePatch(which, {
              branding,
              lettersKind: wants3D ? (side.lettersKind === "none" ? "flat_cut" : side.lettersKind) : "none",
            }),
          });
        }}
        options={BRANDING_OPTIONS}
      />
    );
  }

  if (card.id === "sides_left_letters" || card.id === "sides_right_letters") {
    const which = card.id === "sides_left_letters" ? "left" : "right";
    const side = (which === "left" ? item.leftSide : item.rightSide) ?? createDefaultSideConfig({ enabled: true });
    return (
      <LettersCardBody
        kind={effectiveLettersKindForSide(side)}
        materialId={side.lettersMaterialId}
        widthCm={side.lettersWidthCm}
        heightCm={side.lettersHeightCm}
        count={side.lettersCount}
        lit={side.lettersLit}
        standoffs={side.lettersStandoffs}
        sheetOptions={letterSheetOptions}
        onChange={(patch) => onItemChange(buildSplitSidePatch(which, patch))}
      />
    );
  }

  if (card.id === "sides_left_finish" || card.id === "sides_right_finish") {
    const which = card.id === "sides_left_finish" ? "left" : "right";
    const side = (which === "left" ? item.leftSide : item.rightSide) ?? createDefaultSideConfig({ enabled: true });
    const curCombo = alreadyAnswered
      ? side.plexi && side.lighting
        ? "both"
        : side.plexi
          ? "plexi"
          : side.lighting
            ? "led"
            : "none"
      : null;
    return (
      <div className="space-y-4">
        <OptionCards
          columns={4}
          selected={pickedFlash ?? curCombo}
          onPick={(combo) => {
            const plexi = combo === "plexi" || combo === "both";
            const lighting = combo === "led" || combo === "both";
            tapAndSlide(combo, { itemPatch: buildSplitSidePatch(which, { plexi, lighting }) });
          }}
          options={[
            { value: "none", label: "None", hint: "No plexi or LED" },
            { value: "plexi", label: "Plexi Panel", hint: "Clear / opal acrylic" },
            { value: "led", label: "LED Lighting", hint: "Illuminated edge" },
            { value: "both", label: "Plexi + LED", hint: "Both plexi & LED" },
          ]}
        />
        {plexiSheetOptions.length > 0 ? (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setPlexiSheetSelectOpen((v) => !v)}
              className="text-xs font-medium text-muted hover:text-accent"
            >
              {plexiSheetSelectOpen ? "Hide plexi sheet picker" : "Choose specific plexi sheet (default: Clear 2 mm)"}
            </button>
            {plexiSheetSelectOpen ? (
              <div className="mt-2 max-w-md">
                <CustomSelect
                  compact
                  ariaLabel="Plexi sheet"
                  searchPlaceholder="Search clear / opal plexi…"
                  value={side.plexiMaterialId}
                  options={plexiSheetOptions}
                  onChange={(nextId) => onItemChange(buildSplitSidePatch(which, { plexiMaterialId: nextId }))}
                />
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  /* ---- 3. BACK PANEL --------------------------------------------------------------------- */
  if (card.id === "back_type") {
    return (
      <OptionCards<BackKind>
        columns={2}
        selected={(pickedFlash as BackKind | null) ?? (alreadyAnswered ? item.backKind : null)}
        onPick={(next) => {
          const nextAnswered =
            next === "metal_perforated" ? item.answeredSteps.filter((s) => s !== "hooks") : item.answeredSteps;
          tapAndSlide(next, {
            itemPatch: {
              backKind: next,
              answeredSteps: nextAnswered,
              ...(next === "none" ? { backBranding: "none" } : {}),
              ...(next !== "metal_perforated" ? { hookCount: 0 } : {}),
            },
            ...(next === "none" ? { jumpAfterSection: "back" as const } : {}),
          });
        }}
        options={[
          { value: "mdf_6", label: "MDF 6 mm", hint: "Standard closed back panel" },
          { value: "same_board", label: "Same / Custom Board", hint: "Match stand or choose exact sheet" },
          { value: "metal_perforated", label: "Perforated Metal", hint: "Powder-coated — unlocks display hooks" },
          { value: "none", label: "Open / No Back", hint: "See-through or existing wall" },
        ]}
      />
    );
  }

  if (card.id === "back_brand") {
    return (
      <div className="space-y-5">
        <OptionCards<SurfaceBrandingKind>
          columns={4}
          selected={(pickedFlash as SurfaceBrandingKind | null) ?? (alreadyAnswered ? item.backBranding : null)}
          onPick={(next) => tapAndSlide(next, { itemPatch: buildBrandingPatch("back", next) })}
          options={BRANDING_OPTIONS}
        />

        {item.backKind === "same_board" ? (
          <OptionalOverridesBar>
            <PartMaterialBar
              label="Back panel board material"
              priceBook={priceBook}
              material={item.backMaterial ?? item.bodyMaterial}
              materialId={item.backMaterial !== undefined ? item.backMaterialId : item.backMaterialId ?? item.bodyMaterialId}
              thicknessMm={item.backThicknessMm ?? item.bodyThicknessMm}
              isCustomOverride={item.backMaterial !== undefined}
              standMaterialLabel={standMaterialLabel}
              onSelect={(next) =>
                onItemChange({ backMaterial: next.material, backMaterialId: next.materialId, backThicknessMm: next.thicknessMm })
              }
              onResetToStand={() =>
                onItemChange({ backMaterial: undefined, backMaterialId: undefined, backThicknessMm: undefined })
              }
            />
          </OptionalOverridesBar>
        ) : null}
      </div>
    );
  }

  /* ---- 4. HEADER ------------------------------------------------------------------------- */
  if (card.id === "header_style") {
    return (
      <OptionCards<HeaderStyle>
        columns={5}
        selected={(pickedFlash as HeaderStyle | null) ?? (alreadyAnswered ? deriveHeaderStyle(item) : null)}
        onPick={(next) => {
          const nextFaces = { ...item.printFaces, header: next === "vinyl" || next === "lightbox" };
          const anyFacePrint = Object.values(nextFaces).some(Boolean);
          if (next === "none") {
            tapAndSlide("none", {
              itemPatch: {
                headerKind: "none",
                headerBranding: "none",
                lettersKind: "none",
                lettersLit: false,
                ledHeader: false,
                printFaces: nextFaces,
                printEnabled: anyFacePrint || item.printExtraM2 > 0,
              },
              jumpAfterSection: "header",
            });
          } else if (next === "vinyl") {
            tapAndSlide("vinyl", {
              itemPatch: {
                headerKind: "flat_board",
                headerDepthCm: Math.min(item.headerDepthCm, 5) || 2,
                headerBranding: "print",
                lettersKind: "none",
                lettersLit: false,
                printFaces: nextFaces,
                printEnabled: true,
              },
            });
          } else if (next === "shape_2d") {
            tapAndSlide("shape_2d", {
              itemPatch: {
                headerKind: "flat_board",
                headerBranding: "letters_3d",
                lettersKind: item.lettersKind === "none" ? "embossed_2d" : item.lettersKind,
                lettersLit: false,
                ledHeader: false,
                printFaces: nextFaces,
                printEnabled: anyFacePrint || item.printExtraM2 > 0,
              },
            });
          } else if (next === "shape_2d_lit") {
            tapAndSlide("shape_2d_lit", {
              itemPatch: {
                headerKind: "flat_board",
                headerBranding: "letters_3d",
                lettersKind: item.lettersKind === "none" ? "embossed_2d" : item.lettersKind,
                lettersLit: true,
                ledHeader: true,
                printFaces: nextFaces,
                printEnabled: anyFacePrint || item.printExtraM2 > 0,
              },
            });
          } else {
            tapAndSlide("lightbox", {
              itemPatch: {
                headerKind: "lightbox",
                headerDepthCm: Math.max(12, item.headerDepthCm),
                headerBranding: "print",
                lettersKind: "none",
                lettersLit: false,
                ledHeader: true,
                printFaces: nextFaces,
                printEnabled: true,
              },
            });
          }
        }}
        options={[
          { value: "none", label: "No Header", hint: "Flat top only" },
          { value: "vinyl", label: "Printed Vinyl", hint: "Printed header board" },
          { value: "shape_2d", label: "2D / 3D Letters", hint: "Cut / embossed logo" },
          { value: "shape_2d_lit", label: "2D / 3D + LED", hint: "Illuminated letters" },
          { value: "lightbox", label: "Lightbox", hint: "Backlit milky plexi" },
        ]}
      />
    );
  }

  if (card.id === "header_dims") {
    const style = deriveHeaderStyle(item);
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-3 gap-3">
          <NumberInput large label="Width" value={item.headerWidthCm ?? item.widthCm} unit="cm" min={0.1} max={10000} onChange={(v) => onItemChange({ headerWidthCm: v })} />
          <NumberInput large label="Depth" value={item.headerDepthCm} unit="cm" min={0.1} max={1000} onChange={(v) => onItemChange({ headerDepthCm: v })} />
          <NumberInput large label="Height" value={item.headerHeightCm} unit="cm" min={0.1} max={1000} onChange={(v) => onItemChange({ headerHeightCm: v })} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted">Quick heights:</span>
          {[20, 25, 30, 40, 50].map((h) => (
            <button
              key={h}
              type="button"
              onClick={() => onItemChange({ headerHeightCm: h })}
              className={`rounded-xl border px-3 py-1.5 font-mono text-xs font-medium transition-colors ${
                item.headerHeightCm === h
                  ? "border-accent bg-accent-soft text-accent"
                  : "border-line bg-panel text-ink hover:border-line-strong"
              }`}
            >
              {h} cm
            </button>
          ))}
          <div className="ml-auto">
            {style === "shape_2d" || style === "shape_2d_lit" ? (
              <ToggleChip
                label="Also add vinyl background print"
                checked={item.headerBranding === "both"}
                onChange={(checked) => onItemChange(buildBrandingPatch("header", checked ? "both" : "letters_3d"))}
              />
            ) : (
              <ToggleChip
                label="Also add 3D letters on top"
                checked={item.headerBranding === "both"}
                onChange={(checked) => onItemChange(buildBrandingPatch("header", checked ? "both" : "print"))}
              />
            )}
          </div>
        </div>

        <OptionalOverridesBar>
          <PartMaterialBar
            label="Header material (optional override)"
            priceBook={priceBook}
            material={item.headerMaterial ?? item.bodyMaterial}
            materialId={item.headerMaterial !== undefined ? item.headerMaterialId : item.headerMaterialId ?? item.bodyMaterialId}
            thicknessMm={item.headerThicknessMm ?? item.bodyThicknessMm}
            isCustomOverride={item.headerMaterial !== undefined}
            standMaterialLabel={standMaterialLabel}
            onSelect={(next) =>
              onItemChange({ headerMaterial: next.material, headerMaterialId: next.materialId, headerThicknessMm: next.thicknessMm })
            }
            onResetToStand={() =>
              onItemChange({ headerMaterial: undefined, headerMaterialId: undefined, headerThicknessMm: undefined })
            }
          />
        </OptionalOverridesBar>
      </div>
    );
  }

  if (card.id === "header_letters") {
    return (
      <LettersCardBody
        kind={effectiveHeaderLettersKind(item)}
        materialId={item.lettersMaterialId}
        widthCm={item.lettersWidthCm}
        heightCm={item.lettersHeightCm}
        count={item.lettersCount}
        lit={item.lettersLit}
        standoffs={item.lettersStandoffs}
        sheetOptions={letterSheetOptions}
        onChange={(patch) =>
          onItemChange({
            ...(patch.kind !== undefined ? { lettersKind: patch.kind } : {}),
            ...(patch.materialId !== undefined ? { lettersMaterialId: patch.materialId } : {}),
            ...(patch.widthCm !== undefined ? { lettersWidthCm: patch.widthCm } : {}),
            ...(patch.heightCm !== undefined ? { lettersHeightCm: patch.heightCm } : {}),
            ...(patch.count !== undefined ? { lettersCount: patch.count } : {}),
            ...(patch.lit !== undefined ? { lettersLit: patch.lit, ledHeader: patch.lit } : {}),
            ...(patch.standoffs !== undefined ? { lettersStandoffs: patch.standoffs } : {}),
          })
        }
      />
    );
  }

  /* ---- 5. SHELVES ------------------------------------------------------------------------ */
  if (card.id === "shelves_count") {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          <button
            type="button"
            onClick={() =>
              tapAndSlide("0", {
                itemPatch: { shelfCount: 0, shelfEdge: "none", ledUnderShelves: false },
                jumpAfterSection: "shelves",
              })
            }
            className={`deck-card col-span-2 flex min-h-[86px] flex-col justify-between p-4 text-left ${
              pickedFlash === "0" || (alreadyAnswered && item.shelfCount === 0)
                ? "!border-accent !bg-accent-soft text-accent"
                : ""
            }`}
          >
            <span className="text-sm font-semibold">No Shelves</span>
            <span className="text-xs text-muted">Skip shelves</span>
          </button>

          {[2, 3, 4, 5, 6].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() =>
                tapAndSlide(String(n), {
                  itemPatch: {
                    shelfCount: n,
                    shelfDepthCm: Math.min(item.depthCm, item.shelfDepthCm || Math.max(10, item.depthCm - 5)),
                  },
                })
              }
              className={`deck-card flex min-h-[86px] flex-col items-center justify-center p-3 font-mono ${
                pickedFlash === String(n) || (alreadyAnswered && item.shelfCount === n)
                  ? "!border-accent !bg-accent-soft text-accent"
                  : ""
              }`}
            >
              <span className="text-2xl font-semibold">{n}</span>
              <span className="mt-0.5 font-sans text-[11px] text-muted">shelves</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setCustomShelfCountOpen((v) => !v)}
            className="text-xs font-medium text-muted hover:text-accent"
          >
            {customShelfCountOpen ? "Hide custom count" : "Need a different number of shelves?"}
          </button>
        </div>

        {customShelfCountOpen ? (
          <div className="animate-pop flex max-w-md items-center gap-3">
            <div className="flex-1">
              <Stepper
                label="Custom shelf count"
                value={Math.max(1, item.shelfCount)}
                min={1}
                max={30}
                onChange={(v) =>
                  onItemChange({
                    shelfCount: v,
                    shelfDepthCm: Math.min(item.depthCm, item.shelfDepthCm || Math.max(10, item.depthCm - 5)),
                  })
                }
              />
            </div>
            <button
              type="button"
              onClick={() => onAdvance({ itemPatch: { shelfCount: Math.max(1, item.shelfCount) } })}
              className="btn btn-primary px-4 py-2.5 text-xs"
            >
              Continue
              <ArrowRight size={13.5} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  if (card.id === "shelves_edge") {
    return (
      <div className="space-y-5">
        <OptionCards<ShelfEdgeKind>
          columns={3}
          selected={(pickedFlash as ShelfEdgeKind | null) ?? (alreadyAnswered ? item.shelfEdge : null)}
          onPick={(v) => tapAndSlide(v, { itemPatch: { shelfEdge: v } })}
          options={[
            { value: "none", label: "Plain Edge", hint: "Painted or edge-banded" },
            { value: "plexi_polycarbonate", label: "Plexi + Polycarb", hint: "2 mm + 0.5 mm pocket" },
            { value: "data_strip", label: "Plastic Data Strip", hint: "130 cm clip-on strip" },
            { value: "printed_plexi_strip", label: "Printed Plexi Strip", hint: "2 mm acrylic + tape" },
            { value: "alu_price_rail", label: "Aluminium Rail", hint: "Per linear meter" },
          ]}
        />

        <OptionalOverridesBar>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <NumberInput
              label={`Shelf depth (max ${item.depthCm} cm)`}
              value={Math.min(item.depthCm, item.shelfDepthCm)}
              unit="cm"
              min={0.1}
              max={item.depthCm}
              onChange={(v) => onItemChange({ shelfDepthCm: Math.min(item.depthCm, v) })}
            />
            <div className="flex items-end">
              <div className="w-full">
                <PartMaterialBar
                  label="Shelves material"
                  priceBook={priceBook}
                  material={item.shelfMaterial}
                  materialId={item.shelfMaterialId}
                  thicknessMm={item.shelfThicknessMm}
                  isCustomOverride={!shelfMatchesStand}
                  standMaterialLabel={standMaterialLabel}
                  onSelect={(next) =>
                    onItemChange({ shelfMaterial: next.material, shelfMaterialId: next.materialId, shelfThicknessMm: next.thicknessMm })
                  }
                  onResetToStand={() =>
                    onItemChange({ shelfMaterial: item.bodyMaterial, shelfMaterialId: item.bodyMaterialId, shelfThicknessMm: item.bodyThicknessMm })
                  }
                />
              </div>
            </div>
          </div>
        </OptionalOverridesBar>
      </div>
    );
  }

  if (card.id === "shelves_led") {
    return (
      <div className="space-y-5">
        <OptionCards
          columns={2}
          selected={pickedFlash ?? (alreadyAnswered ? (item.ledUnderShelves ? "yes" : "no") : null)}
          onPick={(choice) => tapAndSlide(choice, { itemPatch: { ledUnderShelves: choice === "yes" } })}
          options={[
            { value: "no", label: "No Under-Shelf LED", hint: "Standard unlit shelves" },
            { value: "yes", label: "Yes, Add Under-Shelf LED", hint: "LED strip under every shelf tier" },
          ]}
        />

        <OptionalOverridesBar>
          <div className="flex flex-wrap items-center gap-2">
            <ToggleChip
              label="Print shelf front strips"
              checked={item.printFaces.shelves}
              onChange={(v) => onItemChange({ printEnabled: true, printFaces: { ...item.printFaces, shelves: v } })}
            />
            <Stepper label="Shelf talkers" value={item.shelfTalkerCount} max={200} onChange={(v) => onItemChange({ shelfTalkerCount: v })} />
            <Stepper label="Wobblers" value={item.wobblerCount} max={200} onChange={(v) => onItemChange({ wobblerCount: v })} />
          </div>
        </OptionalOverridesBar>
      </div>
    );
  }

  /* ---- 6. HOOKS -------------------------------------------------------------------------- */
  if (card.id === "hooks_count") {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
          <button
            type="button"
            onClick={() => tapAndSlide("0", { itemPatch: { hookCount: 0 }, jumpAfterSection: "hooks" })}
            className={`deck-card col-span-2 flex min-h-[86px] flex-col justify-between p-4 text-left ${
              pickedFlash === "0" || (alreadyAnswered && item.hookCount === 0)
                ? "!border-accent !bg-accent-soft text-accent"
                : ""
            }`}
          >
            <span className="text-sm font-semibold">No Hooks</span>
            <span className="text-xs text-muted">Keep perforated back empty</span>
          </button>
          {[15, 20, 30, 40].map((qty) => (
            <button
              key={qty}
              type="button"
              onClick={() => tapAndSlide(String(qty), { itemPatch: { hookCount: qty } })}
              className={`deck-card flex min-h-[86px] flex-col items-center justify-center p-3 font-mono ${
                pickedFlash === String(qty) || (alreadyAnswered && item.hookCount === qty)
                  ? "!border-accent !bg-accent-soft text-accent"
                  : ""
              }`}
            >
              <span className="text-2xl font-semibold">{qty}</span>
              <span className="mt-0.5 font-sans text-[11px] text-muted">hooks</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setCustomHookCountOpen((v) => !v)}
          className="text-xs font-medium text-muted hover:text-accent"
        >
          {customHookCountOpen ? "Hide custom quantity" : "Enter a custom hook quantity"}
        </button>

        {customHookCountOpen ? (
          <div className="animate-pop flex max-w-md items-center gap-3">
            <div className="flex-1">
              <Stepper label="Exact quantity" value={Math.max(1, item.hookCount)} min={1} max={500} onChange={(v) => onItemChange({ hookCount: v })} />
            </div>
            <button
              type="button"
              onClick={() => onAdvance({ itemPatch: { hookCount: Math.max(1, item.hookCount) } })}
              className="btn btn-primary px-4 py-2.5 text-xs"
            >
              Continue
              <ArrowRight size={13.5} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  if (card.id === "hooks_style") {
    const curCombo = alreadyAnswered
      ? `${item.hookStyle}_${item.hookPolycarbonate ? "poly" : "plain"}`
      : null;
    return (
      <OptionCards
        columns={2}
        selected={pickedFlash ?? curCombo}
        onPick={(combo) => {
          const style: HookStyleKind = combo.startsWith("double") ? "double" : "single";
          const poly = combo.endsWith("poly");
          tapAndSlide(combo, {
            itemPatch: {
              hookStyle: style,
              hookPolycarbonate: poly,
              hookItemId: resolveHookItemId(style, poly, item.hookSizeCm, item.backKind, hookAvailableIds),
            },
          });
        }}
        options={[
          { value: "single_plain", label: "Single Hook", hint: "Standard single prong" },
          { value: "single_poly", label: "Single + Price Tag", hint: "With polycarbonate label holder" },
          { value: "double_plain", label: "Double Hook", hint: "Heavy-duty double prong" },
          { value: "double_poly", label: "Double + Price Tag", hint: "Double prong + polycarbonate tag" },
        ]}
      />
    );
  }

  if (card.id === "hooks_size") {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
          {HOOK_SIZES_CM.map((sizeCm) => (
            <button
              key={sizeCm}
              type="button"
              onClick={() =>
                tapAndSlide(String(sizeCm), {
                  itemPatch: {
                    hookSizeCm: sizeCm,
                    hookItemId: resolveHookItemId(item.hookStyle, item.hookPolycarbonate, sizeCm, item.backKind, hookAvailableIds),
                  },
                })
              }
              className={`deck-card flex min-h-[82px] flex-col items-center justify-center font-mono ${
                pickedFlash === String(sizeCm) || (alreadyAnswered && item.hookSizeCm === sizeCm)
                  ? "!border-accent !bg-accent-soft text-accent"
                  : ""
              }`}
            >
              <span className="text-xl font-semibold">{sizeCm}</span>
              <span className="font-sans text-[11px] text-muted">cm</span>
            </button>
          ))}
        </div>

        {hookOptions.length > 0 ? (
          <div>
            <button
              type="button"
              onClick={() => setHookSkuOpen((v) => !v)}
              className="text-xs font-medium text-muted hover:text-accent"
            >
              {hookSkuOpen ? "Hide Price Book SKU" : "Override matched Price Book hook SKU"}
            </button>
            {hookSkuOpen ? (
              <div className="mt-2 max-w-md">
                <CustomSelect compact ariaLabel="Hook SKU" searchPlaceholder="Search hook types…" value={item.hookItemId} options={hookOptions} onChange={(nextId) => onItemChange({ hookItemId: nextId })} />
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  /* ---- 7. BASE, FOOTRAIL & STORAGE ------------------------------------------------------- */
  if (card.id === "base_plinth") {
    return (
      <OptionCards<PlinthKind>
        columns={5}
        selected={(pickedFlash as PlinthKind | null) ?? (alreadyAnswered ? item.plinthKind : null)}
        onPick={(v) =>
          tapAndSlide(v, {
            itemPatch: {
              plinthKind: v,
              plinthHeightCm: v === "none" ? 0 : Math.max(8, item.plinthHeightCm || 10),
            },
          })
        }
        options={[
          { value: "none", label: "None", hint: "Direct on floor" },
          { value: "flush", label: "Flush Plinth", hint: "10 cm base" },
          { value: "setback", label: "Setback Plinth", hint: "Recessed toe-kick" },
          { value: "feet", label: "Levelling Feet", hint: "Adjustable pegs" },
          { value: "wheels", label: "Wheels", hint: "Mobile casters" },
        ]}
      />
    );
  }

  if (card.id === "base_footrail") {
    return (
      <div className="space-y-4">
        <OptionCards
          columns={4}
          selected={pickedFlash ?? (footrailMountChosen ?? (alreadyAnswered && item.footrailMeters === 0 ? "none" : null))}
          onPick={(choice) => {
            if (choice === "none") {
              setFootrailMountChosen(null);
              tapAndSlide("none", { itemPatch: { footrailMeters: 0 } });
            } else {
              const mount = choice as FootrailMountKind;
              setFootrailMountChosen(mount);
              onItemChange({
                footrailMount: mount,
                footrailMeters: Math.max(0.5, item.footrailMeters || Math.round((item.widthCm / 100) * 2) / 2),
              });
            }
          }}
          options={[
            { value: "none", label: "No Footrail", hint: "Skip footrail" },
            { value: "attached", label: "Attached", hint: "Brackets on plinth" },
            { value: "detached", label: "Floor Posts", hint: "Mounted to floor" },
            { value: "both", label: "Stand + Floor", hint: "Heavy-duty support" },
          ]}
        />

        {footrailMountChosen ? (
          <div className="animate-pop space-y-3 rounded-2xl border border-line bg-panel p-4 shadow-soft">
            <span className="block text-xs font-semibold text-ink">Footrail length (meters)</span>
            <div className="flex flex-wrap items-center gap-2">
              {[1, 1.5, 2, 3].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => tapAndSlide(`len-${m}`, { itemPatch: { footrailMeters: m, footrailMount: footrailMountChosen } })}
                  className={`deck-card px-4 py-2 font-mono text-xs font-semibold ${
                    item.footrailMeters === m ? "!border-accent !bg-accent-soft text-accent" : ""
                  }`}
                >
                  {m} m
                </button>
              ))}
              <div className="w-[110px]">
                <NumberInput label="" placeholder="Custom" value={item.footrailMeters} unit="m" min={0.5} max={50} step={0.5} onChange={(v) => onItemChange({ footrailMeters: v })} />
              </div>
              <button
                type="button"
                onClick={() => onAdvance()}
                className="btn btn-primary ml-auto px-4 py-2 text-xs"
              >
                Continue
                <ArrowRight size={13.5} aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  if (card.id === "base_storage") {
    const curChoice = alreadyAnswered
      ? item.doorCount > 0 && item.drawerCount > 0
        ? "both"
        : item.doorCount > 0
          ? "doors"
          : item.drawerCount > 0
            ? "drawers"
            : "none"
      : null;

    return (
      <div className="space-y-4">
        <OptionCards
          columns={4}
          selected={pickedFlash ?? (storageOpen ? curChoice : alreadyAnswered ? curChoice : null)}
          onPick={(choice) => {
            if (choice === "none") {
              setStorageOpen(false);
              tapAndSlide("none", { itemPatch: { doorCount: 0, drawerCount: 0 } });
            } else {
              setStorageOpen(true);
              if (choice === "doors") onItemChange({ doorCount: Math.max(1, item.doorCount || 2), drawerCount: 0 });
              else if (choice === "drawers") onItemChange({ doorCount: 0, drawerCount: Math.max(1, item.drawerCount || 2) });
              else onItemChange({ doorCount: Math.max(1, item.doorCount || 2), drawerCount: Math.max(1, item.drawerCount || 1) });
            }
          }}
          options={[
            { value: "none", label: "No Storage", hint: "Open stand base" },
            { value: "doors", label: "Cabinet Doors", hint: "Hinged storage" },
            { value: "drawers", label: "Drawers", hint: "Slide-out drawers" },
            { value: "both", label: "Doors + Drawers", hint: "Combined storage" },
          ]}
        />

        {storageOpen ? (
          <div className="animate-pop space-y-3 rounded-2xl border border-line bg-panel p-4 shadow-soft">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <Stepper label="Doors" value={item.doorCount} max={20} onChange={(v) => onItemChange({ doorCount: v })} />
              <Stepper label="Drawers" value={item.drawerCount} max={20} onChange={(v) => onItemChange({ drawerCount: v })} />
            </div>
            {item.doorCount > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted">Door latch:</span>
                {(
                  [
                    { value: "push_chinese", label: "Push (Std)" },
                    { value: "push_italian", label: "Push (Italian)" },
                    { value: "lock", label: "Key lock" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onItemChange({ doorLatch: opt.value as DoorLatchKind })}
                    className={`rounded-xl border px-3 py-1.5 text-xs font-medium ${
                      item.doorLatch === opt.value
                        ? "border-accent bg-accent-soft text-accent"
                        : "border-line bg-bg text-ink"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            ) : null}
            {item.drawerCount > 0 ? (
              <div className="flex flex-wrap items-center gap-2.5">
                {slideOptions.length > 0 ? (
                  <div className="min-w-[200px]">
                    <CustomSelect compact ariaLabel="Drawer slide" value={item.drawerSlideItemId} options={slideOptions} onChange={(nextId) => onItemChange({ drawerSlideItemId: nextId })} />
                  </div>
                ) : null}
                <ToggleChip label="Drawer locks" checked={item.drawerLocks} onChange={(v) => onItemChange({ drawerLocks: v })} />
              </div>
            ) : null}
            <div className="flex justify-end">
              <button type="button" onClick={() => onAdvance()} className="btn btn-primary px-5 py-2 text-xs">
                Continue
                <ArrowRight size={13.5} aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  if (card.id === "base_front_brand") {
    return (
      <OptionCards<SurfaceBrandingKind>
        columns={4}
        selected={(pickedFlash as SurfaceBrandingKind | null) ?? (alreadyAnswered ? item.frontBranding : null)}
        onPick={(next) => tapAndSlide(next, { itemPatch: buildBrandingPatch("front", next) })}
        options={BRANDING_OPTIONS}
      />
    );
  }

  /* ---- 8. PRINT & EXTRAS ----------------------------------------------------------------- */
  if (card.id === "extras_print") {
    return (
      <OptionCards<PrintType>
        columns={5}
        selected={(pickedFlash as PrintType | null) ?? (alreadyAnswered ? item.printType : null)}
        onPick={(next) => tapAndSlide(next, { itemPatch: { printType: next } })}
        options={PRINT_MEDIA_OPTIONS}
      />
    );
  }

  if (card.id === "extras_pick") {
    const tiles: { id: ExtraTileId; icon: LucideIcon; label: string; status: string; active: boolean }[] = [
      { id: "led", icon: Lightbulb, label: "LED Strips", status: ledM > 0 ? `${ledM} m LED` : "None", active: ledM > 0 || item.includeDimmer },
      {
        id: "spots",
        icon: Sun,
        label: "Spots & Neon",
        status:
          item.spotlightCount > 0 || item.t5TubeCount > 0 || item.neonMeters > 0
            ? [item.spotlightCount ? `${item.spotlightCount} spots` : null, item.t5TubeCount ? `${item.t5TubeCount} T5` : null, item.neonMeters ? `${item.neonMeters}m neon` : null].filter(Boolean).join(" · ")
            : "None",
        active: item.spotlightCount > 0 || item.t5TubeCount > 0 || item.neonMeters > 0,
      },
      { id: "tv", icon: Monitor, label: "TV / Screen", status: item.tvCount > 0 ? `${item.tvCount} screen` : "None", active: item.tvCount > 0 },
      {
        id: "floor",
        icon: Frame,
        label: "Flooring",
        status: item.floorEnabled ? (item.floorKind === "carpet" ? "Carpet" : `Raised +${item.floorElevationCm} cm`) : "None",
        active: item.floorEnabled,
      },
      {
        id: "steel",
        icon: Sparkles,
        label: "Steel & Plexi Box",
        status: item.steelFrameKg > 0 || item.plexiTopBox ? [item.steelFrameKg ? `${item.steelFrameKg} kg` : null, item.plexiTopBox ? "Plexi box" : null].filter(Boolean).join(" · ") : "None",
        active: item.steelFrameKg > 0 || item.plexiTopBox,
      },
      {
        id: "electrical",
        icon: Plug,
        label: "Power & Extra Print",
        status: item.powerStripCount > 0 || item.includeBreaker || item.printExtraM2 > 0 ? [item.powerStripCount ? `${item.powerStripCount} strips` : null, item.includeBreaker ? "Breaker" : null, item.printExtraM2 ? `+${item.printExtraM2} m²` : null].filter(Boolean).join(" · ") : "None",
        active: item.powerStripCount > 0 || item.includeBreaker || item.printExtraM2 > 0,
      },
    ];

    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {tiles.map((tile) => {
            const Icon = tile.icon;
            const isSelected = activeExtraTile === tile.id;
            return (
              <button
                key={tile.id}
                type="button"
                onClick={() => setActiveExtraTile((cur) => (cur === tile.id ? null : tile.id))}
                className={`deck-card flex flex-col items-start p-4 text-left ${
                  isSelected
                    ? "!border-accent !bg-accent-soft text-accent"
                    : tile.active
                      ? "!border-accent-line !bg-accent-soft/35 text-ink"
                      : ""
                }`}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className={`flex h-8 w-8 items-center justify-center rounded-xl ${isSelected || tile.active ? "bg-accent text-on-accent" : "bg-raised text-muted"}`}>
                    <Icon size={16} strokeWidth={2} aria-hidden="true" />
                  </span>
                  {tile.active ? (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent text-on-accent">
                      <Check size={11} strokeWidth={3} aria-hidden="true" />
                    </span>
                  ) : null}
                </div>
                <span className="mt-3 block text-sm font-semibold">{tile.label}</span>
                <span className={`mt-0.5 block text-xs ${tile.active ? "text-accent" : "text-muted"}`}>{tile.status}</span>
              </button>
            );
          })}
        </div>

        {!hasAnyExtraSelected ? (
          <button
            type="button"
            onClick={() => tapAndSlide("none")}
            className={`deck-card flex w-full items-center justify-center gap-2 py-3.5 text-xs font-semibold text-ink ${
              pickedFlash === "none" ? "!border-accent !bg-accent-soft text-accent" : ""
            }`}
          >
            <span>None of these — continue to Delivery</span>
            <ArrowRight size={14} aria-hidden="true" />
          </button>
        ) : null}

        {activeExtraTile === "led" ? (
          <div className="animate-pop space-y-3 rounded-2xl border border-accent-line bg-panel p-4 shadow-soft">
            <div className="flex flex-wrap gap-2">
              <ToggleChip label="Header LED" disabled={item.headerKind === "none"} checked={item.ledHeader} onChange={(v) => onItemChange({ ledHeader: v })} />
              <ToggleChip label="Under-shelf LED" disabled={item.shelfCount === 0} checked={item.ledUnderShelves} onChange={(v) => onItemChange({ ledUnderShelves: v })} />
              <ToggleChip label="Indirect floor LED" disabled={!item.floorEnabled} checked={item.ledFloorIndirect} onChange={(v) => onItemChange({ ledFloorIndirect: v })} />
              <ToggleChip label="12V Dimmer" checked={item.includeDimmer} onChange={(v) => onItemChange({ includeDimmer: v })} />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[180px_1fr] sm:items-end">
              <NumberInput label="Extra LED strip" value={item.ledExtraMeters} unit="m" min={0} max={500} step={0.5} onChange={(v) => onItemChange({ ledExtraMeters: v })} />
              {ledM > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { value: "surface", label: "Surface" },
                      { value: "recessed", label: "Recessed" },
                      { value: "alu_12x7", label: "12×7 mm" },
                      { value: "none", label: "No profile" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onItemChange({ ledProfileKind: opt.value as LedProfileKind })}
                      className={`rounded-xl border px-3 py-1.5 text-xs font-medium ${
                        item.ledProfileKind === opt.value ? "border-accent bg-accent-soft text-accent" : "border-line bg-bg text-ink"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {activeExtraTile === "spots" ? (
          <div className="animate-pop grid grid-cols-1 gap-3 rounded-2xl border border-accent-line bg-panel p-4 shadow-soft sm:grid-cols-3">
            <Stepper label="Spotlights" value={item.spotlightCount} max={100} onChange={(v) => onItemChange({ spotlightCount: v })} />
            <Stepper label="T5 tubes" value={item.t5TubeCount} max={100} onChange={(v) => onItemChange({ t5TubeCount: v })} />
            <NumberInput label="Neon flex" value={item.neonMeters} unit="m" min={0} max={200} step={0.5} onChange={(v) => onItemChange({ neonMeters: v })} />
          </div>
        ) : null}

        {activeExtraTile === "tv" ? (
          <div className="animate-pop flex flex-wrap items-center gap-3 rounded-2xl border border-accent-line bg-panel p-4 shadow-soft">
            <Stepper label="TV screens (includes mount, HDMI & player)" value={item.tvCount} max={20} onChange={(v) => onItemChange({ tvCount: v })} />
          </div>
        ) : null}

        {activeExtraTile === "floor" ? (
          <div className="animate-pop flex flex-wrap items-end gap-3 rounded-2xl border border-accent-line bg-panel p-4 shadow-soft">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { value: "none", label: "No floor" },
                  { value: "carpet", label: "Carpet" },
                  { value: "raised_platform", label: "Raised MDF platform" },
                ] as const
              ).map((opt) => {
                const active = (!item.floorEnabled && opt.value === "none") || (item.floorEnabled && item.floorKind === opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      if (opt.value === "none") onItemChange({ floorEnabled: false, ledFloorIndirect: false });
                      else onItemChange({ floorEnabled: true, floorKind: opt.value });
                    }}
                    className={`rounded-xl border px-3.5 py-2 text-xs font-medium ${
                      active ? "border-accent bg-accent-soft text-accent" : "border-line bg-bg text-ink"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            {item.floorEnabled && item.floorKind === "raised_platform" ? (
              <div className="w-[150px]">
                <NumberInput label="Elevation" value={item.floorElevationCm} unit="cm" min={2} max={50} onChange={(v) => onItemChange({ floorElevationCm: v })} />
              </div>
            ) : null}
          </div>
        ) : null}

        {activeExtraTile === "steel" ? (
          <div className="animate-pop flex flex-wrap items-end gap-3 rounded-2xl border border-accent-line bg-panel p-4 shadow-soft">
            <div className="w-[180px]">
              <NumberInput label="Steel support frame" value={item.steelFrameKg} unit="kg" min={0} max={5000} step={5} onChange={(v) => onItemChange({ steelFrameKg: v })} />
            </div>
            <div className="pb-1">
              <ToggleChip label="Clear plexi cover box (4 mm)" checked={item.plexiTopBox} onChange={(v) => onItemChange({ plexiTopBox: v })} />
            </div>
          </div>
        ) : null}

        {activeExtraTile === "electrical" ? (
          <div className="animate-pop grid grid-cols-1 gap-3 rounded-2xl border border-accent-line bg-panel p-4 shadow-soft sm:grid-cols-3 sm:items-end">
            <Stepper label="Power strips" value={item.powerStripCount} max={20} onChange={(v) => onItemChange({ powerStripCount: v })} />
            <NumberInput label="Extra print area" value={item.printExtraM2} unit="m²" min={0} max={500} step={0.25} onChange={(v) => onItemChange({ printExtraM2: v, ...(v > 0 ? { printEnabled: true } : {}) })} />
            <div className="pb-1">
              <ToggleChip label="Electrical breaker" checked={item.includeBreaker} onChange={(v) => onItemChange({ includeBreaker: v })} />
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  /* ---- 9. DELIVERY & LABOR --------------------------------------------------------------- */
  if (card.id === "delivery_zone") {
    return (
      <div className="space-y-4">
        <OptionCards<DeliveryZone>
          columns={2}
          selected={(pickedFlash as DeliveryZone | null) ?? (outOfBeirutOpen ? "out_of_beirut" : alreadyAnswered ? config.deliveryZone : null)}
          onPick={(zone) => {
            if (zone === "beirut") {
              setOutOfBeirutOpen(false);
              tapAndSlide("beirut", { configPatch: { deliveryZone: "beirut", deliveryCity: "" } });
            } else {
              setOutOfBeirutOpen(true);
              onConfigChange({ deliveryZone: "out_of_beirut", deliveryCity: config.deliveryCity || LEBANON_CITIES[0] });
            }
          }}
          options={[
            { value: "beirut", label: "Beirut", hint: "Standard local delivery" },
            { value: "out_of_beirut", label: "Out of Beirut", hint: "Choose city / region" },
          ]}
        />

        {outOfBeirutOpen ? (
          <div className="animate-pop space-y-3 rounded-2xl border border-line bg-panel p-4 shadow-soft">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-muted">City / Region</span>
                <CustomSelect
                  compact
                  ariaLabel="Delivery city"
                  searchPlaceholder="Search city or region…"
                  value={LEBANON_CITIES.includes(config.deliveryCity as (typeof LEBANON_CITIES)[number]) ? config.deliveryCity : "Other city"}
                  options={cityOptions}
                  onChange={(city) => onConfigChange({ deliveryCity: city === "Other city" ? "" : city })}
                />
                {!LEBANON_CITIES.includes(config.deliveryCity as (typeof LEBANON_CITIES)[number]) || config.deliveryCity === "Other city" ? (
                  <input
                    type="text"
                    value={config.deliveryCity === "Other city" ? "" : config.deliveryCity}
                    onChange={(e) => onConfigChange({ deliveryCity: e.target.value })}
                    placeholder="Type city / area…"
                    className="field py-1.5 text-xs"
                  />
                ) : null}
              </div>

              <div className="grid grid-cols-2 gap-2 self-end">
                <Stepper label="Trips" value={config.transportTrips} max={50} onChange={(v) => onConfigChange({ transportTrips: v })} />
                {canReadPrices ? (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-bg px-3 py-2">
                    <span className="text-xs text-muted">Rate</span>
                    <div className="flex items-center gap-1">
                      <span className="font-mono text-xs text-subtle">$</span>
                      <input
                        type="number"
                        min={0}
                        step={5}
                        value={Math.round((config.deliveryCustomPriceCents ?? defaultTransportCents) / 100)}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (!Number.isFinite(val) || val < 0) return;
                          onConfigChange({ deliveryCustomPriceCents: Math.round(val * 100) });
                        }}
                        className="w-14 rounded border border-line bg-panel px-1.5 py-0.5 text-right font-mono text-xs font-semibold text-ink tabular-nums"
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="flex justify-end">
              <button type="button" onClick={() => onAdvance()} className="btn btn-primary px-5 py-2 text-xs">
                Continue
                <ArrowRight size={13.5} aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  if (card.id === "delivery_days") {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[7, 10, 15, 20].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => tapAndSlide(String(d), { configPatch: { productionDays: d } })}
              className={`deck-card flex min-h-[86px] flex-col items-center justify-center font-mono ${
                pickedFlash === String(d) || (alreadyAnswered && config.productionDays === d)
                  ? "!border-accent !bg-accent-soft text-accent"
                  : ""
              }`}
            >
              <span className="text-2xl font-semibold">{d}</span>
              <span className="mt-0.5 font-sans text-xs text-muted">working days</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setCustomDaysOpen((v) => !v)}
          className="text-xs font-medium text-muted hover:text-accent"
        >
          {customDaysOpen ? "Hide custom lead time" : "Need a custom number of days?"}
        </button>

        {customDaysOpen ? (
          <div className="animate-pop flex max-w-sm items-end gap-3">
            <div className="flex-1">
              <NumberInput label="Custom lead time" value={config.productionDays} unit="days" min={1} max={365} onChange={(v) => onConfigChange({ productionDays: Math.max(1, Math.round(v)) })} />
            </div>
            <button type="button" onClick={() => onAdvance()} className="btn btn-primary px-4 py-2.5 text-xs">
              Continue
              <ArrowRight size={13.5} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  if (card.id === "delivery_install") {
    return (
      <div className="space-y-4">
        <OptionCards
          columns={4}
          selected={pickedFlash ?? (alreadyAnswered ? String(config.installHours) : null)}
          onPick={(val) => tapAndSlide(val, { configPatch: { installHours: Number(val) } })}
          options={[
            { value: "0", label: "Drop-off Only", hint: "No on-site crew" },
            { value: "2", label: "2 Hours", hint: "Quick setup" },
            { value: "4", label: "4 Hours", hint: "Half-day install" },
            { value: "8", label: "8 Hours", hint: "Full-day install" },
          ]}
        />

        <button
          type="button"
          onClick={() => setCustomInstallOpen((v) => !v)}
          className="text-xs font-medium text-muted hover:text-accent"
        >
          {customInstallOpen ? "Hide custom hours" : "Enter custom installation hours"}
        </button>

        {customInstallOpen ? (
          <div className="animate-pop flex max-w-sm items-end gap-3">
            <div className="flex-1">
              <NumberInput label="Install hours" value={config.installHours} unit="h" min={0} max={500} onChange={(v) => onConfigChange({ installHours: v })} />
            </div>
            <button type="button" onClick={() => onAdvance()} className="btn btn-primary px-4 py-2.5 text-xs">
              Continue
              <ArrowRight size={13.5} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  /* ---- 9D. HARDWARE PACK & OPTIONAL WORKSHOP HOURS --------------------------------------- */
  const totalAutoHours =
    Math.round(
      (suggestedLabor.workshopHours +
        suggestedLabor.paintHours +
        suggestedLabor.cncHours +
        suggestedLabor.laserHours +
        suggestedLabor.artworkHours) *
        10,
    ) / 10;

  // Keep Paintbrush used cleanly
  void Paintbrush;

  return (
    <div className="space-y-5">
      <OptionCards<HardwarePack>
        columns={4}
        selected={(pickedFlash as HardwarePack | null) ?? (alreadyAnswered ? config.hardwarePack : null)}
        onPick={(v) => tapAndSlide(v, { configPatch: { hardwarePack: v, deliveryConfirmed: true } })}
        options={[
          { value: "none", label: "None", hint: "No hardware pack" },
          { value: "light", label: "Light", hint: "Signage / small unit" },
          { value: "standard", label: "Standard", hint: "1–2 stands" },
          { value: "heavy", label: "Heavy", hint: "Booth / bulk build" },
        ]}
      />

      <div className="overflow-hidden rounded-2xl border border-line bg-panel shadow-soft">
        <button
          type="button"
          onClick={() => setAdvancedLogisticsOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-raised/45"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <SlidersHorizontal size={14} className="shrink-0 text-subtle" aria-hidden="true" />
            <div className="min-w-0">
              <span className="block text-xs font-semibold text-ink">Workshop hours &amp; packaging (optional)</span>
              <span className="block truncate text-[11px] text-muted">
                {config.laborAuto ? `Auto-estimated (~${totalAutoHours}h)` : "Custom labor hours"}
                {config.wrappingRolls > 0 ? ` · ${config.wrappingRolls} wrap` : ""}
              </span>
            </div>
          </div>
          <ChevronDown
            size={14}
            className={`shrink-0 text-subtle transition-transform ${advancedLogisticsOpen ? "rotate-180 text-accent" : ""}`}
          />
        </button>

        {advancedLogisticsOpen ? (
          <div className="animate-pop space-y-3 border-t border-line px-4 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink">Workshop labor</span>
              <ToggleChip
                label="Auto-estimate"
                checked={config.laborAuto}
                onChange={(auto) =>
                  onConfigChange(
                    auto
                      ? { laborAuto: true }
                      : {
                          laborAuto: false,
                          workshopHours: suggestedLabor.workshopHours,
                          paintHours: suggestedLabor.paintHours,
                          cncHours: suggestedLabor.cncHours,
                          laserHours: suggestedLabor.laserHours,
                          artworkHours: suggestedLabor.artworkHours,
                        },
                  )
                }
              />
            </div>

            {config.laborAuto ? (
              <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-xl bg-raised/50 px-3 py-2 text-xs text-muted">
                <span>Carpentry: <strong className="font-mono text-ink">{suggestedLabor.workshopHours}h</strong></span>
                <span>Painting: <strong className="font-mono text-ink">{suggestedLabor.paintHours}h</strong></span>
                <span>CNC: <strong className="font-mono text-ink">{suggestedLabor.cncHours}h</strong></span>
                <span>Laser: <strong className="font-mono text-ink">{suggestedLabor.laserHours}h</strong></span>
                <span>Artwork: <strong className="font-mono text-ink">{suggestedLabor.artworkHours}h</strong></span>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <NumberInput label="Carpentry" value={config.workshopHours} unit="h" max={2000} step={0.5} onChange={(v) => onConfigChange({ workshopHours: v })} />
                <NumberInput label="Painting" value={config.paintHours} unit="h" max={2000} step={0.5} onChange={(v) => onConfigChange({ paintHours: v })} />
                <NumberInput label="CNC" value={config.cncHours} unit="h" max={500} step={0.5} onChange={(v) => onConfigChange({ cncHours: v })} />
                <NumberInput label="Laser" value={config.laserHours} unit="h" max={500} step={0.5} onChange={(v) => onConfigChange({ laserHours: v })} />
                <NumberInput label="Artwork" value={config.artworkHours} unit="h" max={500} step={0.5} onChange={(v) => onConfigChange({ artworkHours: v })} />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Stepper label="Stretch wrap" value={config.wrappingRolls} max={100} unit="roll" onChange={(v) => onConfigChange({ wrappingRolls: v })} />
              <Stepper label="Bubble wrap" value={config.bubbleWrapRolls} max={100} unit="roll" onChange={(v) => onConfigChange({ bubbleWrapRolls: v })} />
              <Stepper label="Packaging sets" value={config.packagingSets} max={100} onChange={(v) => onConfigChange({ packagingSets: v })} />
              <Stepper label="Site visit" value={config.siteVisitCount} max={50} onChange={(v) => onConfigChange({ siteVisitCount: v })} />
              <Stepper label="Dismantle" value={config.dismantleHours} max={500} step={1} unit="h" onChange={(v) => onConfigChange({ dismantleHours: v })} />
              <Stepper label="Electrician" value={config.electricianHours} max={500} step={1} unit="h" onChange={(v) => onConfigChange({ electricianHours: v })} />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
