"use client";

import {
  ArrowRight,
  Box,
  Check,
  ChevronDown,
  Columns2,
  Grid2x2,
  Layers,
  LayoutPanelTop,
  Lightbulb,
  Minus,
  Paintbrush,
  Pin,
  Plus,
  Ruler,
  TriangleAlert,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { CustomSelect, type SelectOption } from "@/components/workspace/manual-pricing/custom-select";
import {
  formatMaterialLabel,
  MaterialThicknessPicker,
} from "@/components/workspace/manual-pricing/material-thickness-picker";
import {
  effectiveHeaderLettersKind,
  effectiveSideLettersKind,
  hasAnyPrintOnItem,
  ledMetersForItem,
  printAreaM2ForItem,
  type SuggestedLabor,
} from "@/lib/manual-pricing/compile";
import {
  deriveHeaderStyle,
  HOOK_SIZES_CM,
  LEBANON_CITIES,
  resolveHookItemId,
  type BackKind,
  type ChecklistStepId,
  type DeliveryZone,
  type DieCutKind,
  type DoorLatchKind,
  type HardwarePack,
  type HeaderStyle,
  type HookStyleKind,
  type LedProfileKind,
  type LettersKind,
  type ManualItemConfig,
  type ManualQuoteConfig,
  type PlinthKind,
  type PrintType,
  type ShelfEdgeKind,
  type SurfaceBrandingKind,
} from "@/lib/manual-pricing/schema";
import { formatPrice } from "@/lib/studio/permissions";
import { useCanReadPrices } from "@/lib/studio/use-access";
import type { PriceBook } from "@/lib/systems/materials";

const PRINT_MEDIA_OPTIONS: SelectOption[] = [
  { value: "vinyl_laminated", label: "High-res vinyl + lamination", hint: "Standard shop branding finish" },
  { value: "vinyl_only", label: "Vinyl / sticker (no lamination)", hint: "Short-term promos & events" },
  { value: "direct_plexi", label: "Direct UV print on plexi", hint: "Rigid acrylic panel graphic" },
  { value: "direct_pvc", label: "Direct UV print on PVC / foam", hint: "Lightweight foamex graphic" },
  { value: "backlit", label: "Backlit visual (lightbox)", hint: "Translucent film for illuminated headers" },
];

const BRANDING_OPTIONS: { value: SurfaceBrandingKind; label: string }[] = [
  { value: "none", label: "None" },
  { value: "print", label: "Print" },
  { value: "letters_3d", label: "3D Letters" },
  { value: "both", label: "Print + 3D" },
];

/* --- Reusable micro-controls ---------------------------------------------------------------- */

function StepCard({
  stepNumber,
  stepId,
  icon: Icon,
  title,
  summary,
  done,
  open,
  isLast,
  onToggle,
  onConfirm,
  children,
}: {
  stepNumber: number;
  stepId: ChecklistStepId;
  icon: LucideIcon;
  title: string;
  summary: string;
  done: boolean;
  open: boolean;
  isLast?: boolean;
  onToggle: () => void;
  onConfirm: () => void;
  children: ReactNode;
}) {
  return (
    <section
      id={`manual-step-${stepId}`}
      className={`overflow-hidden rounded-xl border transition-colors ${
        open
          ? "border-accent-line bg-panel shadow-float"
          : done
            ? "border-line bg-panel shadow-soft"
            : "border-warn/35 bg-panel shadow-soft"
      }`}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-raised/45"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg font-mono text-[11px] font-bold transition-colors ${
              done
                ? "bg-success-soft text-success"
                : open
                  ? "bg-accent text-on-accent"
                  : "bg-raised text-muted"
            }`}
          >
            {done ? <Check size={13} strokeWidth={2.7} aria-hidden="true" /> : stepNumber}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Icon size={12.5} strokeWidth={2.1} className="shrink-0 text-subtle" aria-hidden="true" />
              <p className="truncate text-[12.5px] font-semibold tracking-tight text-ink">{title}</p>
            </div>
            <p className="truncate text-[11px] text-muted">{summary}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
              done ? "bg-success-soft text-success" : "bg-warn-soft text-warn"
            }`}
          >
            {done ? "Done" : "To confirm"}
          </span>
          <ChevronDown
            size={14}
            strokeWidth={2.2}
            aria-hidden="true"
            className={`shrink-0 text-subtle transition-transform duration-150 ${open ? "rotate-180 text-accent" : ""}`}
          />
        </div>
      </button>

      {open ? (
        <div className="border-t border-line px-3.5 py-3.5 space-y-3.5">
          {children}
          <div className="flex items-center justify-between gap-2 border-t border-line/70 pt-3">
            <span className="text-[11px] text-muted">
              {done ? "Step confirmed — you can still edit anytime." : "Confirm this step so nothing is missed."}
            </span>
            <button
              type="button"
              onClick={onConfirm}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                done
                  ? "border border-line-strong bg-raised text-ink hover:border-accent-line hover:text-accent"
                  : "bg-accent text-on-accent shadow-soft hover:brightness-105"
              }`}
            >
              {isLast ? (
                <>
                  <Check size={13} strokeWidth={2.5} aria-hidden="true" />
                  {done ? "Confirmed" : "Confirm & Finish"}
                </>
              ) : (
                <>
                  <span>{done ? "Next step" : "Confirm & Next"}</span>
                  <ArrowRight size={13} strokeWidth={2.3} aria-hidden="true" />
                </>
              )}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function PillGroup<T extends string>({
  value,
  options,
  onChange,
  columns,
}: {
  value: T;
  options: { value: T; label: string; hint?: string }[];
  onChange: (next: T) => void;
  columns?: 2 | 3 | 4;
}) {
  const layoutClass =
    columns === 4
      ? "grid grid-cols-2 gap-1.5 sm:grid-cols-4"
      : columns === 3
        ? "grid grid-cols-3 gap-1.5"
        : columns === 2
          ? "grid grid-cols-2 gap-1.5"
          : "flex flex-wrap gap-1.5";
  return (
    <div className={layoutClass}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`rounded-xl border px-2.5 py-2 text-left transition-all ${
              active
                ? "border-accent bg-accent-soft text-accent shadow-soft"
                : "border-line bg-bg text-ink hover:border-line-strong hover:bg-raised/60"
            }`}
          >
            <span className="block text-xs font-semibold leading-4">{opt.label}</span>
            {opt.hint ? <span className="mt-0.5 block text-[10px] text-muted">{opt.hint}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

function YesNoChoice({
  label,
  value,
  noLabel = "No",
  yesLabel = "Yes",
  onChange,
}: {
  label?: string;
  value: boolean;
  noLabel?: string;
  yesLabel?: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <div>
      {label ? <span className="mb-1.5 block text-[11px] font-medium text-muted">{label}</span> : null}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => onChange(false)}
          className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-all ${
            !value
              ? "border-accent bg-accent-soft text-accent shadow-soft"
              : "border-line bg-bg text-muted hover:border-line-strong hover:text-ink"
          }`}
        >
          {noLabel}
        </button>
        <button
          type="button"
          onClick={() => onChange(true)}
          className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-all ${
            value
              ? "border-accent bg-accent-soft text-accent shadow-soft"
              : "border-line bg-bg text-muted hover:border-line-strong hover:text-ink"
          }`}
        >
          {yesLabel}
        </button>
      </div>
    </div>
  );
}

function ToggleChip({
  label,
  checked,
  disabled = false,
  title,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  title?: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      aria-pressed={checked}
      onClick={() => onChange(!checked)}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
        checked
          ? "border-accent bg-accent-soft text-accent shadow-soft"
          : "border-line bg-bg text-muted hover:border-line-strong hover:text-ink"
      }`}
    >
      <span
        className={`flex h-3.5 w-3.5 items-center justify-center rounded border text-[9px] font-bold ${
          checked ? "border-accent bg-accent text-on-accent" : "border-line-strong bg-panel text-transparent"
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
  max = 5000,
  step = 1,
  placeholder,
  onChange,
}: {
  label: string;
  value: number;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  onChange: (next: number) => void;
}) {
  return (
    <label className="block text-[11px] font-medium text-muted">
      <span>{label}</span>
      <div className="relative mt-1 flex items-center">
        <input
          type="number"
          min={min}
          max={max}
          step={step}
          value={Number.isFinite(value) ? value : 0}
          placeholder={placeholder}
          onChange={(event) => {
            const parsed = Number(event.target.value);
            if (!Number.isFinite(parsed)) return;
            onChange(Math.max(min, Math.min(max, parsed)));
          }}
          className="field py-1.5 pr-9 font-mono text-xs tabular-nums"
        />
        {unit ? (
          <span className="pointer-events-none absolute right-2.5 font-mono text-[10.5px] text-subtle">
            {unit}
          </span>
        ) : null}
      </div>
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
    <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-bg px-2.5 py-1.5">
      <span className="text-xs font-medium text-ink">{label}</span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={value <= min}
          aria-label={`Decrease ${label}`}
          onClick={() => onChange(Math.max(min, Math.round((value - step) * 100) / 100))}
          className="flex h-6 w-6 items-center justify-center rounded-md border border-line bg-panel text-muted transition-colors hover:border-line-strong hover:text-ink disabled:opacity-35"
        >
          <Minus size={11.5} strokeWidth={2.4} aria-hidden="true" />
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
          className="flex h-6 w-6 items-center justify-center rounded-md border border-line bg-panel text-muted transition-colors hover:border-line-strong hover:text-ink disabled:opacity-35"
        >
          <Plus size={11.5} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function LettersSubPanel({
  title,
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
  title: string;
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
    <div className="space-y-2.5 rounded-xl border border-accent-line/60 bg-raised/35 p-3">
      <p className="text-[11.5px] font-semibold text-ink">{title}</p>
      <PillGroup<LettersKind>
        columns={3}
        value={safeKind}
        onChange={(next) => onChange({ kind: next })}
        options={[
          { value: "flat_cut", label: "Flat-cut 3D", hint: "Laser / CNC" },
          { value: "embossed_2d", label: "2D Embossed", hint: "MDF + Plexi" },
          { value: "built_up", label: "Built-up 3D", hint: "Hollow box" },
        ]}
      />

      {safeKind !== "built_up" ? (
        <div className="space-y-1">
          <span className="block text-[11px] font-medium text-muted">Letter / logo sheet material</span>
          <CustomSelect
            ariaLabel={`${title} sheet material`}
            searchPlaceholder="Search acrylic, PVC, MDF…"
            value={materialId}
            options={sheetOptions}
            onChange={(next) => onChange({ materialId: next })}
          />
        </div>
      ) : null}

      <div className="grid grid-cols-3 gap-2">
        <NumberInput label="Logo W" value={widthCm} unit="cm" min={5} max={1000} onChange={(v) => onChange({ widthCm: v })} />
        <NumberInput label="Logo H" value={heightCm} unit="cm" min={5} max={300} onChange={(v) => onChange({ heightCm: v })} />
        <NumberInput label="Letters" value={count} unit="pcs" min={1} max={100} onChange={(v) => onChange({ count: Math.round(v) })} />
      </div>

      <div className="flex flex-wrap gap-1.5">
        <ToggleChip label="Backlit / halo LED" checked={lit} onChange={(v) => onChange({ lit: v })} />
        <ToggleChip label="Chrome standoffs" checked={standoffs} onChange={(v) => onChange({ standoffs: v })} />
      </div>
    </div>
  );
}

/* --- Main Guided 9-Step Sections ------------------------------------------------------------ */

export function ItemSections({
  item,
  config,
  priceBook,
  suggestedLabor,
  openStep,
  onOpenStep,
  onConfirmStep,
  onItemChange,
  onConfigChange,
}: {
  item: ManualItemConfig;
  config: ManualQuoteConfig;
  priceBook: PriceBook;
  suggestedLabor: SuggestedLabor;
  openStep: ChecklistStepId | null;
  onOpenStep: (step: ChecklistStepId | null) => void;
  onConfirmStep: (step: ChecklistStepId) => void;
  onItemChange: (patch: Partial<ManualItemConfig>) => void;
  onConfigChange: (patch: Partial<ManualQuoteConfig>) => void;
}) {
  const canReadPrices = useCanReadPrices();
  const [sideCustomMatOpen, setSideCustomMatOpen] = useState(false);
  const [headerCustomMatOpen, setHeaderCustomMatOpen] = useState(false);
  const answered = useMemo(() => new Set(item.answeredSteps), [item.answeredSteps]);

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
    const sheets = priceBook.materials.filter((mat) => mat.id.startsWith("acrylic-") || mat.id.startsWith("polycarbonate-"));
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

  const bodyMatSummary = item.includeBody
    ? formatMaterialLabel(item.bodyMaterial, item.bodyThicknessMm, item.bodyMaterialId, priceBook)
    : "No main body";

  const hasCustomSideMat = item.sideMaterial !== undefined || item.sideThicknessMm !== undefined || item.sideMaterialId !== undefined;
  const effectiveSideMat = item.sideMaterial ?? item.bodyMaterial;
  const effectiveSideT = item.sideThicknessMm ?? item.bodyThicknessMm;
  const effectiveSideMatId = item.sideMaterial !== undefined ? item.sideMaterialId : item.sideMaterialId ?? item.bodyMaterialId;
  const sideMatSummary = formatMaterialLabel(effectiveSideMat, effectiveSideT, effectiveSideMatId, priceBook);

  const hasCustomHeaderMat = item.headerMaterial !== undefined || item.headerThicknessMm !== undefined || item.headerMaterialId !== undefined;
  const effectiveHeaderMat = item.headerMaterial ?? item.bodyMaterial;
  const effectiveHeaderT = item.headerThicknessMm ?? item.bodyThicknessMm;
  const effectiveHeaderMatId = item.headerMaterial !== undefined ? item.headerMaterialId : item.headerMaterialId ?? item.bodyMaterialId;
  const headerMatSummary = formatMaterialLabel(effectiveHeaderMat, effectiveHeaderT, effectiveHeaderMatId, priceBook);

  const hooksAllowed = item.backKind === "metal_perforated";

  const printM2 = printAreaM2ForItem(item);
  const ledM = ledMetersForItem(item);
  const anyPrint = hasAnyPrintOnItem(item);

  const defaultBodyH = Math.max(
    10,
    Math.round((item.heightCm - (item.headerKind !== "none" && item.preset !== "booth" && item.preset !== "signage" ? item.headerHeightCm : 0)) * 10) / 10,
  );
  const effectiveSideD = item.sideDepthCm ?? item.depthCm;
  const effectiveSideH = item.sideHeightCm ?? defaultBodyH;
  const effectiveHeaderW = item.headerWidthCm ?? item.widthCm;

  const sidePrintM2 = Math.round(item.sideCount * (effectiveSideD / 100) * (effectiveSideH / 100) * 100) / 100;
  const headerPrintM2 = Math.round((effectiveHeaderW / 100) * (item.headerHeightCm / 100) * 100) / 100;
  const backPrintM2 = Math.round((item.widthCm / 100) * (item.heightCm / 100) * 100) / 100;

  const brandingLabel = (b: SurfaceBrandingKind) =>
    b === "both" ? "Print + 3D" : b === "letters_3d" ? "3D Letters" : b === "print" ? "Print" : "Plain";

  function patchBranding(face: "sides" | "header" | "back" | "front", next: SurfaceBrandingKind) {
    const wantsPrint = next === "print" || next === "both";
    const wants3D = next === "letters_3d" || next === "both";
    const nextFaces = { ...item.printFaces, [face]: wantsPrint };
    const anyFacePrint = Object.values(nextFaces).some(Boolean);

    if (face === "sides") {
      onItemChange({
        sideBranding: next,
        sideLettersKind: wants3D ? (item.sideLettersKind === "none" ? "flat_cut" : item.sideLettersKind) : "none",
        printFaces: nextFaces,
        printEnabled: anyFacePrint || item.printExtraM2 > 0,
      });
    } else if (face === "header") {
      onItemChange({
        headerBranding: next,
        lettersKind: wants3D ? (item.lettersKind === "none" ? "flat_cut" : item.lettersKind) : "none",
        printFaces: nextFaces,
        printEnabled: anyFacePrint || item.printExtraM2 > 0,
      });
    } else if (face === "back") {
      onItemChange({
        backBranding: next,
        printFaces: nextFaces,
        printEnabled: anyFacePrint || item.printExtraM2 > 0,
      });
    } else {
      onItemChange({
        frontBranding: next,
        printFaces: nextFaces,
        printEnabled: anyFacePrint || item.printExtraM2 > 0,
      });
    }
  }

  function toggle(step: ChecklistStepId) {
    onOpenStep(openStep === step ? null : step);
  }

  // Step summaries
  const headerStyle = deriveHeaderStyle(item);
  const headerStyleSummary: Record<HeaderStyle, string> = {
    none: "No header",
    vinyl: "Vinyl",
    shape_2d: "2D shape",
    shape_2d_lit: "2D shape + lighting",
    lightbox: "Lightbox",
  };
  const effectiveDieCut: DieCutKind = item.sideDieCut !== "none" ? item.sideDieCut : item.shapedSides ? "cnc" : "none";

  const basicsSummary = `${item.widthCm} × ${item.depthCm} × ${item.heightCm} cm · ${bodyMatSummary}`;
  const sideExtrasSummary = [
    hasCustomSideMat ? sideMatSummary : null,
    brandingLabel(item.sideBranding),
    effectiveDieCut !== "none" ? `${effectiveDieCut.toUpperCase()} die-cut` : null,
    item.sidePlexi ? "Plexi" : null,
    item.sideLighting ? "LED" : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const sidesSummary =
    item.sideCount === 0
      ? "No side panels"
      : `${item.sideCount} ${item.sideCount === 1 ? "side" : "sides"} (${effectiveSideD}×${effectiveSideH} cm) · ${sideExtrasSummary}`;
  const backSummary =
    item.backKind === "none"
      ? "Open / no back"
      : `${item.backKind === "mdf_6" ? "Wood / MDF 6 mm" : item.backKind === "same_board" ? `Wood / Same board (${item.bodyThicknessMm} mm)` : "Perforated metal"} · ${brandingLabel(item.backBranding)}`;
  const headerSummary =
    headerStyle === "none"
      ? "No header"
      : `${headerStyleSummary[headerStyle]} · ${effectiveHeaderW}×${item.headerDepthCm}×${item.headerHeightCm} cm`;
  const shelvesSummary =
    item.shelfCount === 0
      ? "No shelves"
      : `${item.shelfCount} ${item.shelfCount === 1 ? "shelf" : "shelves"} (${item.shelfDepthCm} cm deep)${item.ledUnderShelves ? " · LED" : ""}${item.shelfEdge !== "none" ? " · price strip" : ""}`;
  const hooksSummary = !hooksAllowed
    ? item.backKind === "none"
      ? "Not available (no back panel)"
      : "Not available (MDF / wood back)"
    : item.hookCount === 0
      ? "No hooks"
      : `${item.hookCount} × ${item.hookStyle === "double" ? "double" : "single"} ${item.hookSizeCm} cm${item.hookPolycarbonate ? " (with polycarb)" : ""}`;
  const baseParts: string[] = [];
  if (item.plinthKind !== "none") baseParts.push(`${item.plinthKind} ${item.plinthHeightCm} cm`);
  if (item.footrailMeters > 0) baseParts.push(`Footrail ${item.footrailMeters} m`);
  if (item.doorCount > 0) baseParts.push(`${item.doorCount} ${item.doorCount === 1 ? "door" : "doors"}`);
  if (item.drawerCount > 0) baseParts.push(`${item.drawerCount} ${item.drawerCount === 1 ? "drawer" : "drawers"}`);
  if (item.frontBranding !== "none") baseParts.push(`Front ${brandingLabel(item.frontBranding)}`);
  const baseSummary = baseParts.length > 0 ? baseParts.join(" · ") : "Open base, no footrail or storage";

  const extrasParts: string[] = [];
  if (ledM > 0) extrasParts.push(`${ledM} m LED`);
  if (item.spotlightCount > 0) extrasParts.push(`${item.spotlightCount} spots`);
  if (item.tvCount > 0) extrasParts.push(`${item.tvCount} TV`);
  if (item.floorEnabled) extrasParts.push(item.floorKind === "carpet" ? "Carpet" : `Floor +${item.floorElevationCm} cm`);
  if (printM2 > 0) extrasParts.push(`${printM2} m² print`);
  const extrasSummary = extrasParts.length > 0 ? extrasParts.join(" · ") : "No lighting, TV, or flooring";

  const deliveryParts: string[] = [];
  deliveryParts.push(
    config.deliveryZone === "out_of_beirut"
      ? `Out of Beirut${config.deliveryCity ? ` (${config.deliveryCity.split(" (")[0]})` : ""}`
      : "Beirut",
  );
  deliveryParts.push(`${config.productionDays}d lead time`);
  if (config.installHours > 0) deliveryParts.push(`${config.installHours}h install`);
  const deliverySummary = deliveryParts.join(" · ");

  return (
    <div className="space-y-2.5">
      {/* 1. SIZE & MATERIAL (No MDF toggle — direct material selection) */}
      <StepCard
        stepNumber={1}
        stepId="basics"
        icon={Ruler}
        title="Size & Material"
        summary={basicsSummary}
        done={answered.has("basics")}
        open={openStep === "basics"}
        onToggle={() => toggle("basics")}
        onConfirm={() => onConfirmStep("basics")}
      >
        <div>
          <span className="mb-1.5 block text-[11px] font-semibold text-ink">Overall stand dimensions (cm)</span>
          <div className="grid grid-cols-3 gap-2">
            <NumberInput label="Width (W)" value={item.widthCm} unit="cm" min={10} max={2000} onChange={(v) => onItemChange({ widthCm: v })} />
            <NumberInput
              label="Depth (D)"
              value={item.depthCm}
              unit="cm"
              min={5}
              max={2000}
              onChange={(v) =>
                onItemChange({
                  depthCm: v,
                  shelfDepthCm: Math.min(item.shelfDepthCm, Math.max(10, v - 3)),
                })
              }
            />
            <NumberInput label="Height (H)" value={item.heightCm} unit="cm" min={10} max={1000} onChange={(v) => onItemChange({ heightCm: v })} />
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-ink">Choose material &amp; thickness</span>
            <span className="text-[10.5px] text-muted">From Price Book</span>
          </div>
          <MaterialThicknessPicker
            priceBook={priceBook}
            material={item.bodyMaterial}
            materialId={item.bodyMaterialId}
            thicknessMm={item.bodyThicknessMm}
            active={item.includeBody}
            onSelect={(next) =>
              onItemChange({
                includeBody: true,
                bodyMaterial: next.material,
                bodyMaterialId: next.materialId,
                bodyThicknessMm: next.thicknessMm,
                shelfMaterial: next.material,
                shelfMaterialId: next.materialId,
                shelfThicknessMm: next.thicknessMm,
              })
            }
            extraActions={
              <button
                type="button"
                onClick={() => onItemChange({ includeBody: !item.includeBody })}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  !item.includeBody
                    ? "border-accent bg-accent-soft text-accent shadow-soft"
                    : "border-line bg-bg text-subtle hover:border-line-strong hover:text-ink"
                }`}
              >
                <span>No main body (dressing / sign)</span>
              </button>
            }
          />
        </div>
      </StepCard>

      {/* 2. SIDES (Count, W/D/H in cm, Print or 3D Letters on Sides) */}
      <StepCard
        stepNumber={2}
        stepId="sides"
        icon={Columns2}
        title="Sides"
        summary={sidesSummary}
        done={answered.has("sides")}
        open={openStep === "sides"}
        onToggle={() => toggle("sides")}
        onConfirm={() => onConfirmStep("sides")}
      >
        <div>
          <span className="mb-1.5 block text-[11px] font-semibold text-ink">Does this stand have side panels?</span>
          <PillGroup<string>
            columns={3}
            value={String(item.sideCount)}
            onChange={(v) => {
              const count = Number(v);
              onItemChange({
                sideCount: count,
                ...(count === 0 ? { sideBranding: "none", sideLettersKind: "none" } : {}),
              });
            }}
            options={[
              { value: "0", label: "No sides", hint: "Open sides" },
              { value: "1", label: "1 side", hint: "Single wall" },
              { value: "2", label: "2 sides", hint: "Left & right" },
            ]}
          />
        </div>

        {item.sideCount > 0 ? (
          <>
            {/* Side material & thickness */}
            <div className="space-y-2">
              <span className="block text-[11px] font-semibold text-ink">Sides material &amp; thickness</span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSideCustomMatOpen(false);
                    onItemChange({
                      sideMaterial: undefined,
                      sideMaterialId: undefined,
                      sideThicknessMm: undefined,
                    });
                  }}
                  className={`rounded-xl border px-2.5 py-2 text-left transition-all ${
                    !hasCustomSideMat && !sideCustomMatOpen
                      ? "border-accent bg-accent-soft text-accent shadow-soft"
                      : "border-line bg-bg text-ink hover:border-line-strong hover:bg-raised/60"
                  }`}
                >
                  <span className="block text-xs font-semibold leading-4">Same as body</span>
                  <span className="mt-0.5 block truncate text-[10px] text-muted">{bodyMatSummary}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSideCustomMatOpen((open) => !open)}
                  className={`rounded-xl border px-2.5 py-2 text-left transition-all ${
                    hasCustomSideMat || sideCustomMatOpen
                      ? "border-accent bg-accent-soft text-accent shadow-soft"
                      : "border-line bg-bg text-ink hover:border-line-strong hover:bg-raised/60"
                  }`}
                >
                  <span className="block text-xs font-semibold leading-4">Different material</span>
                  <span className="mt-0.5 block truncate text-[10px] text-muted">
                    {hasCustomSideMat ? sideMatSummary : "Pick material & mm"}
                  </span>
                </button>
              </div>

              {hasCustomSideMat || sideCustomMatOpen ? (
                <MaterialThicknessPicker
                  priceBook={priceBook}
                  material={effectiveSideMat}
                  materialId={effectiveSideMatId}
                  thicknessMm={effectiveSideT}
                  onSelect={(next) => {
                    onItemChange({
                      sideMaterial: next.material,
                      sideMaterialId: next.materialId,
                      sideThicknessMm: next.thicknessMm,
                    });
                  }}
                />
              ) : null}
            </div>

            <div className="rounded-xl border border-line bg-raised/30 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-ink">Side panel dimensions (cm)</span>
                {item.sideDepthCm !== undefined || item.sideHeightCm !== undefined ? (
                  <button
                    type="button"
                    onClick={() => onItemChange({ sideDepthCm: undefined, sideHeightCm: undefined })}
                    className="text-[10.5px] font-medium text-accent hover:underline"
                  >
                    Match stand size
                  </button>
                ) : (
                  <span className="font-mono text-[10.5px] text-muted">{sideMatSummary}</span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <NumberInput
                  label="Depth (D)"
                  value={effectiveSideD}
                  unit="cm"
                  min={5}
                  max={2000}
                  onChange={(v) => onItemChange({ sideDepthCm: v })}
                />
                <NumberInput
                  label="Height (H)"
                  value={effectiveSideH}
                  unit="cm"
                  min={10}
                  max={1000}
                  onChange={(v) => onItemChange({ sideHeightCm: v })}
                />
              </div>
            </div>

            {/* Die-cut CNC / Laser */}
            <div>
              <span className="mb-1.5 block text-[11px] font-semibold text-ink">Die-cut (CNC / Laser)</span>
              <PillGroup<DieCutKind>
                columns={3}
                value={effectiveDieCut}
                onChange={(next) =>
                  onItemChange({
                    sideDieCut: next,
                    shapedSides: next === "cnc",
                  })
                }
                options={[
                  { value: "none", label: "Straight cut", hint: "Standard saw" },
                  { value: "cnc", label: "CNC die-cut", hint: "Shaped / curved" },
                  { value: "laser", label: "Laser die-cut", hint: "Fine acrylic / thin" },
                ]}
              />
            </div>

            {/* Vinyl / 3D branding on sides */}
            <div>
              <span className="mb-1.5 block text-[11px] font-semibold text-ink">Vinyl / 3D branding on sides</span>
              <PillGroup<SurfaceBrandingKind>
                columns={4}
                value={item.sideBranding}
                onChange={(next) => patchBranding("sides", next)}
                options={BRANDING_OPTIONS}
              />
            </div>

            {item.sideBranding === "print" || item.sideBranding === "both" ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-accent-line/50 bg-accent-soft/40 px-3 py-2 text-xs">
                <span className="font-medium text-ink">Sides vinyl area ({item.sideCount} × {effectiveSideD} × {effectiveSideH} cm)</span>
                <span className="font-mono font-semibold text-accent">{sidePrintM2} m²</span>
              </div>
            ) : null}

            {item.sideBranding === "letters_3d" || item.sideBranding === "both" ? (
              <LettersSubPanel
                title={`3D Letters on sides (×${item.sideCount})`}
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
            ) : null}

            {/* Plexi on sides (Yes / No) + Lighting on sides (Yes / No) */}
            <div className="grid grid-cols-1 gap-3 border-t border-line/70 pt-3 sm:grid-cols-2">
              <YesNoChoice
                label="Plexi on sides?"
                value={item.sidePlexi}
                noLabel="No plexi"
                yesLabel="Yes, add plexi"
                onChange={(yes) => onItemChange({ sidePlexi: yes })}
              />
              <YesNoChoice
                label="Lighting on sides?"
                value={item.sideLighting}
                noLabel="No lighting"
                yesLabel="Yes, add LED"
                onChange={(yes) => onItemChange({ sideLighting: yes })}
              />
            </div>

            {item.sidePlexi && plexiSheetOptions.length > 0 ? (
              <div className="space-y-1">
                <span className="block text-[11px] font-medium text-muted">Side plexi sheet</span>
                <CustomSelect
                  ariaLabel="Side plexi sheet"
                  searchPlaceholder="Search clear / opal plexi…"
                  value={item.sidePlexiMaterialId}
                  options={plexiSheetOptions}
                  onChange={(nextId) => onItemChange({ sidePlexiMaterialId: nextId })}
                />
              </div>
            ) : null}
          </>
        ) : null}
      </StepCard>

      {/* 3. BACK PANEL */}
      <StepCard
        stepNumber={3}
        stepId="back"
        icon={Grid2x2}
        title="Back Panel"
        summary={backSummary}
        done={answered.has("back")}
        open={openStep === "back"}
        onToggle={() => toggle("back")}
        onConfirm={() => onConfirmStep("back")}
      >
        <div>
          <span className="mb-1.5 block text-[11px] font-semibold text-ink">Choose back panel type</span>
          <PillGroup<BackKind>
            columns={2}
            value={item.backKind}
            onChange={(next) =>
              onItemChange({
                backKind: next,
                ...(next === "none" ? { backBranding: "none" } : {}),
                // Workshop rule: display hooks only mount on a perforated metal back
                ...(next !== "metal_perforated" ? { hookCount: 0 } : {}),
              })
            }
            options={[
              { value: "mdf_6", label: "MDF 6 mm", hint: "Standard closed back (no hooks)" },
              { value: "same_board", label: `Same board (${item.bodyThicknessMm} mm)`, hint: "Heavy-duty (no hooks)" },
              { value: "metal_perforated", label: "Perforated metal", hint: "Powder-coated — supports hooks" },
              { value: "none", label: "Open / No back", hint: "See-through or existing wall" },
            ]}
          />
          {item.backKind === "metal_perforated" ? (
            <p className="mt-2 rounded-lg border border-success/30 bg-success-soft/60 px-2.5 py-1.5 text-[11px] font-medium text-success">
              Perforated metal selected — display hooks are unlocked in Step 6.
            </p>
          ) : null}
        </div>

        {item.backKind !== "none" ? (
          <>
            <div>
              <span className="mb-1.5 block text-[11px] font-semibold text-ink">Branding on back panel</span>
              <PillGroup<SurfaceBrandingKind>
                columns={4}
                value={item.backBranding}
                onChange={(next) => patchBranding("back", next)}
                options={BRANDING_OPTIONS}
              />
            </div>
            {item.backBranding === "print" || item.backBranding === "both" ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-accent-line/50 bg-accent-soft/40 px-3 py-2 text-xs">
                <span className="font-medium text-ink">Back print area ({item.widthCm} × {item.heightCm} cm)</span>
                <span className="font-mono font-semibold text-accent">{backPrintM2} m²</span>
              </div>
            ) : null}
          </>
        ) : null}
      </StepCard>

      {/* 4. HEADER / TOPPER (W × D × H in cm + Print or 3D Letters on Header) */}
      <StepCard
        stepNumber={4}
        stepId="header"
        icon={LayoutPanelTop}
        title="Header / Topper"
        summary={headerSummary}
        done={answered.has("header")}
        open={openStep === "header"}
        onToggle={() => toggle("header")}
        onConfirm={() => onConfirmStep("header")}
      >
        <div>
          <span className="mb-1.5 block text-[11px] font-semibold text-ink">Header style</span>
          <PillGroup<HeaderStyle>
            columns={2}
            value={headerStyle}
            onChange={(next) => {
              const nextFaces = { ...item.printFaces, header: next === "vinyl" || next === "lightbox" };
              const anyFacePrint = Object.values(nextFaces).some(Boolean);
              if (next === "none") {
                onItemChange({
                  headerKind: "none",
                  headerBranding: "none",
                  lettersKind: "none",
                  lettersLit: false,
                  ledHeader: false,
                  printFaces: nextFaces,
                  printEnabled: anyFacePrint || item.printExtraM2 > 0,
                });
              } else if (next === "vinyl") {
                onItemChange({
                  headerKind: "flat_board",
                  headerBranding: "print",
                  lettersKind: "none",
                  lettersLit: false,
                  printFaces: nextFaces,
                  printEnabled: true,
                });
              } else if (next === "shape_2d") {
                onItemChange({
                  headerKind: "flat_board",
                  headerBranding: "letters_3d",
                  lettersKind: item.lettersKind === "none" ? "embossed_2d" : item.lettersKind,
                  lettersLit: false,
                  ledHeader: false,
                  printFaces: nextFaces,
                  printEnabled: anyFacePrint || item.printExtraM2 > 0,
                });
              } else if (next === "shape_2d_lit") {
                onItemChange({
                  headerKind: "flat_board",
                  headerBranding: "letters_3d",
                  lettersKind: item.lettersKind === "none" ? "embossed_2d" : item.lettersKind,
                  lettersLit: true,
                  ledHeader: true,
                  printFaces: nextFaces,
                  printEnabled: anyFacePrint || item.printExtraM2 > 0,
                });
              } else {
                onItemChange({
                  headerKind: "lightbox",
                  headerDepthCm: Math.max(12, item.headerDepthCm),
                  headerBranding: "print",
                  lettersKind: "none",
                  lettersLit: false,
                  ledHeader: true,
                  printFaces: nextFaces,
                  printEnabled: true,
                });
              }
            }}
            options={[
              { value: "none", label: "No header", hint: "Flat top only" },
              { value: "vinyl", label: "1. Vinyl", hint: "Printed header board" },
              { value: "shape_2d", label: "2. 2D Shape", hint: "Embossed / 3D letters" },
              { value: "shape_2d_lit", label: "3. 2D Shape + Lighting", hint: "Embossed + LED glow" },
              { value: "lightbox", label: "4. Lightbox", hint: "Backlit milky plexi box" },
            ]}
          />
        </div>

        {item.headerKind !== "none" ? (
          <>
            {/* Header material & thickness */}
            <div className="space-y-2">
              <span className="block text-[11px] font-semibold text-ink">Header material &amp; thickness</span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setHeaderCustomMatOpen(false);
                    onItemChange({
                      headerMaterial: undefined,
                      headerMaterialId: undefined,
                      headerThicknessMm: undefined,
                    });
                  }}
                  className={`rounded-xl border px-2.5 py-2 text-left transition-all ${
                    !hasCustomHeaderMat && !headerCustomMatOpen
                      ? "border-accent bg-accent-soft text-accent shadow-soft"
                      : "border-line bg-bg text-ink hover:border-line-strong hover:bg-raised/60"
                  }`}
                >
                  <span className="block text-xs font-semibold leading-4">Same as body</span>
                  <span className="mt-0.5 block truncate text-[10px] text-muted">{bodyMatSummary}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setHeaderCustomMatOpen((open) => !open)}
                  className={`rounded-xl border px-2.5 py-2 text-left transition-all ${
                    hasCustomHeaderMat || headerCustomMatOpen
                      ? "border-accent bg-accent-soft text-accent shadow-soft"
                      : "border-line bg-bg text-ink hover:border-line-strong hover:bg-raised/60"
                  }`}
                >
                  <span className="block text-xs font-semibold leading-4">Different material</span>
                  <span className="mt-0.5 block truncate text-[10px] text-muted">
                    {hasCustomHeaderMat ? headerMatSummary : "Pick material & mm"}
                  </span>
                </button>
              </div>

              {hasCustomHeaderMat || headerCustomMatOpen ? (
                <MaterialThicknessPicker
                  priceBook={priceBook}
                  material={effectiveHeaderMat}
                  materialId={effectiveHeaderMatId}
                  thicknessMm={effectiveHeaderT}
                  onSelect={(next) => {
                    onItemChange({
                      headerMaterial: next.material,
                      headerMaterialId: next.materialId,
                      headerThicknessMm: next.thicknessMm,
                    });
                  }}
                />
              ) : null}
            </div>

            <div className="rounded-xl border border-line bg-raised/30 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-ink">Header dimensions (W × D × H cm)</span>
                {item.headerWidthCm !== undefined ? (
                  <button
                    type="button"
                    onClick={() => onItemChange({ headerWidthCm: undefined })}
                    className="text-[10.5px] font-medium text-accent hover:underline"
                  >
                    Match stand width
                  </button>
                ) : (
                  <span className="text-[10px] text-muted">D ≥ 5 cm adds box returns</span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <NumberInput
                  label="Width (W)"
                  value={effectiveHeaderW}
                  unit="cm"
                  min={10}
                  max={2000}
                  onChange={(v) => onItemChange({ headerWidthCm: v })}
                />
                <NumberInput
                  label="Depth (D)"
                  value={item.headerDepthCm}
                  unit="cm"
                  min={1}
                  max={200}
                  onChange={(v) => onItemChange({ headerDepthCm: v })}
                />
                <NumberInput
                  label="Height (H)"
                  value={item.headerHeightCm}
                  unit="cm"
                  min={10}
                  max={200}
                  onChange={(v) => onItemChange({ headerHeightCm: v })}
                />
              </div>
            </div>

            {/* Optional combine vinyl + 3D letters */}
            <div className="flex flex-wrap gap-1.5">
              {headerStyle === "shape_2d" || headerStyle === "shape_2d_lit" ? (
                <ToggleChip
                  label="Also add vinyl background print on header"
                  checked={item.headerBranding === "both"}
                  onChange={(checked) => patchBranding("header", checked ? "both" : "letters_3d")}
                />
              ) : (
                <ToggleChip
                  label="Also add 3D letters on top of header"
                  checked={item.headerBranding === "both"}
                  onChange={(checked) => patchBranding("header", checked ? "both" : "print")}
                />
              )}
            </div>

            {item.headerBranding === "print" || item.headerBranding === "both" ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-accent-line/50 bg-accent-soft/40 px-3 py-2 text-xs">
                <span className="font-medium text-ink">Header print area ({effectiveHeaderW} × {item.headerHeightCm} cm)</span>
                <span className="font-mono font-semibold text-accent">{headerPrintM2} m²</span>
              </div>
            ) : null}

            {item.headerBranding === "letters_3d" || item.headerBranding === "both" ? (
              <LettersSubPanel
                title="2D Shape / 3D Letters on Header"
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
            ) : null}
          </>
        ) : null}
      </StepCard>

      {/* 5. SHELVES & PRICE STRIPS */}
      <StepCard
        stepNumber={5}
        stepId="shelves"
        icon={Layers}
        title="Shelves & Price Strips"
        summary={shelvesSummary}
        done={answered.has("shelves")}
        open={openStep === "shelves"}
        onToggle={() => toggle("shelves")}
        onConfirm={() => onConfirmStep("shelves")}
      >
        <YesNoChoice
          label="Does this stand have shelves?"
          value={item.shelfCount > 0}
          noLabel="No shelves"
          yesLabel="Yes, add shelves"
          onChange={(yes) =>
            onItemChange({
              shelfCount: yes ? Math.max(1, item.shelfCount || 4) : 0,
              ...(!yes ? { shelfEdge: "none", ledUnderShelves: false } : {}),
            })
          }
        />

        {item.shelfCount > 0 ? (
          <>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Stepper label="Number of shelves" value={item.shelfCount} min={1} max={30} onChange={(v) => onItemChange({ shelfCount: v })} />
              <NumberInput
                label="Shelf depth"
                value={item.shelfDepthCm}
                unit="cm"
                min={5}
                max={200}
                onChange={(v) => onItemChange({ shelfDepthCm: v })}
              />
            </div>

            <div>
              <span className="mb-1.5 block text-[11px] font-semibold text-ink">Shelf front / price edge</span>
              <PillGroup<ShelfEdgeKind>
                columns={2}
                value={item.shelfEdge}
                onChange={(v) => onItemChange({ shelfEdge: v })}
                options={[
                  { value: "none", label: "Plain edge", hint: "Painted / banded" },
                  { value: "plexi_polycarbonate", label: "Plexi + polycarb", hint: "2 mm + 0.5 mm pocket" },
                  { value: "data_strip", label: "Plastic data strip", hint: "130 cm clip-on" },
                  { value: "printed_plexi_strip", label: "Printed plexi strip", hint: "2 mm + tape" },
                  { value: "alu_price_rail", label: "Aluminium price rail", hint: "Per linear meter" },
                ]}
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              <ToggleChip label="Under-shelf LED strip" checked={item.ledUnderShelves} onChange={(v) => onItemChange({ ledUnderShelves: v })} />
              <ToggleChip
                label="Print shelf front strips"
                checked={item.printFaces.shelves}
                onChange={(v) =>
                  onItemChange({
                    printEnabled: true,
                    printFaces: { ...item.printFaces, shelves: v },
                  })
                }
              />
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Stepper label="Shelf talkers" value={item.shelfTalkerCount} max={200} onChange={(v) => onItemChange({ shelfTalkerCount: v })} />
              <Stepper label="Wobblers" value={item.wobblerCount} max={200} onChange={(v) => onItemChange({ wobblerCount: v })} />
            </div>
          </>
        ) : null}
      </StepCard>

      {/* 6. HOOKS */}
      <StepCard
        stepNumber={6}
        stepId="hooks"
        icon={Pin}
        title="Hooks"
        summary={hooksSummary}
        done={answered.has("hooks")}
        open={openStep === "hooks"}
        onToggle={() => toggle("hooks")}
        onConfirm={() => onConfirmStep("hooks")}
      >
        {!hooksAllowed ? (
          <div className="space-y-2.5 rounded-xl border border-warn/40 bg-warn-soft/65 p-3">
            <div className="flex items-start gap-2 text-warn">
              <TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
              <div className="space-y-1 text-xs">
                <p className="font-semibold text-ink">
                  {item.backKind === "none"
                    ? "Can't add hooks without a Perforated Metal back panel."
                    : "Can't add hooks on an MDF / wood back panel."}
                </p>
                <p className="text-[11.5px] leading-4 text-muted">
                  Display hooks require a <strong className="text-ink">Perforated Metal</strong> back panel. Switch the back panel below if you want to add hooks, or confirm to continue without hooks.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onItemChange({
                  backKind: "metal_perforated",
                  hookCount: Math.max(20, item.hookCount),
                  hookItemId: resolveHookItemId(
                    item.hookStyle,
                    item.hookPolycarbonate,
                    item.hookSizeCm,
                    "metal_perforated",
                    hookAvailableIds,
                  ),
                })
              }
              className="btn btn-secondary w-full py-1.5 text-xs"
            >
              Switch Back Panel to Perforated Metal &amp; add hooks
            </button>
          </div>
        ) : (
          <>
            <YesNoChoice
              label="Are there display hooks on this stand?"
              value={item.hookCount > 0}
              noLabel="No hooks"
              yesLabel="Yes, add hooks"
              onChange={(yes) => onItemChange({ hookCount: yes ? Math.max(1, item.hookCount || 20) : 0 })}
            />

            {item.hookCount > 0 ? (
              <>
                {/* Guided Hook Spec: Single/Double, Polycarbonate, Size, Qty */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <span className="mb-1.5 block text-[11px] font-semibold text-ink">Hook type</span>
                    <PillGroup<HookStyleKind>
                      columns={2}
                      value={item.hookStyle}
                      onChange={(style) =>
                        onItemChange({
                          hookStyle: style,
                          hookItemId: resolveHookItemId(style, item.hookPolycarbonate, item.hookSizeCm, item.backKind, hookAvailableIds),
                        })
                      }
                      options={[
                        { value: "single", label: "Single hook" },
                        { value: "double", label: "Double hook" },
                      ]}
                    />
                  </div>
                  <YesNoChoice
                    label="With polycarbonate price tag?"
                    value={item.hookPolycarbonate}
                    noLabel="Without"
                    yesLabel="With polycarb"
                    onChange={(poly) =>
                      onItemChange({
                        hookPolycarbonate: poly,
                        hookItemId: resolveHookItemId(item.hookStyle, poly, item.hookSizeCm, item.backKind, hookAvailableIds),
                      })
                    }
                  />
                </div>

                <div>
                  <span className="mb-1.5 block text-[11px] font-semibold text-ink">Hook size (length)</span>
                  <div className="flex flex-wrap gap-1.5">
                    {HOOK_SIZES_CM.map((sizeCm) => (
                      <button
                        key={sizeCm}
                        type="button"
                        onClick={() =>
                          onItemChange({
                            hookSizeCm: sizeCm,
                            hookItemId: resolveHookItemId(item.hookStyle, item.hookPolycarbonate, sizeCm, item.backKind, hookAvailableIds),
                          })
                        }
                        className={`rounded-lg border px-2.5 py-1 font-mono text-xs font-medium transition-colors ${
                          item.hookSizeCm === sizeCm
                            ? "border-accent bg-accent-soft text-accent shadow-soft"
                            : "border-line bg-bg text-muted hover:border-line-strong hover:text-ink"
                        }`}
                      >
                        {sizeCm} cm
                      </button>
                    ))}
                  </div>
                </div>

                <Stepper label="Quantity of hooks" value={item.hookCount} min={1} max={500} onChange={(v) => onItemChange({ hookCount: v })} />

                <div className="flex flex-wrap gap-1.5">
                  {[10, 15, 20, 30, 40, 50].map((presetQty) => (
                    <button
                      key={presetQty}
                      type="button"
                      onClick={() => onItemChange({ hookCount: presetQty })}
                      className={`rounded-lg border px-2.5 py-1 font-mono text-xs font-medium transition-colors ${
                        item.hookCount === presetQty
                          ? "border-accent bg-accent-soft text-accent"
                          : "border-line bg-bg text-muted hover:border-line-strong hover:text-ink"
                      }`}
                    >
                      {presetQty} hooks
                    </button>
                  ))}
                </div>

                {hookOptions.length > 0 ? (
                  <div className="space-y-1">
                    <span className="block text-[11px] font-medium text-muted">Matched Price Book hook (override if needed)</span>
                    <CustomSelect
                      ariaLabel="Hook SKU from Price Book"
                      searchPlaceholder="Search hook types…"
                      value={item.hookItemId}
                      options={hookOptions}
                      onChange={(nextId) => onItemChange({ hookItemId: nextId })}
                    />
                  </div>
                ) : null}
              </>
            ) : null}
          </>
        )}
      </StepCard>

      {/* 7. BASE, FOOTRAIL & STORAGE */}
      <StepCard
        stepNumber={7}
        stepId="base_storage"
        icon={Box}
        title="Base, Footrail & Storage"
        summary={baseSummary}
        done={answered.has("base_storage")}
        open={openStep === "base_storage"}
        onToggle={() => toggle("base_storage")}
        onConfirm={() => onConfirmStep("base_storage")}
      >
        {/* Base / Plinth */}
        <div>
          <span className="mb-1.5 block text-[11px] font-semibold text-ink">Base / Plinth</span>
          <PillGroup<PlinthKind>
            value={item.plinthKind}
            onChange={(v) =>
              onItemChange({
                plinthKind: v,
                plinthHeightCm: v === "none" ? 0 : Math.max(8, item.plinthHeightCm || 10),
              })
            }
            options={[
              { value: "none", label: "None" },
              { value: "flush", label: "Flush plinth" },
              { value: "setback", label: "Setback plinth" },
              { value: "feet", label: "Levelling feet" },
              { value: "wheels", label: "Wheels" },
            ]}
          />
          {item.plinthKind !== "none" && item.plinthKind !== "wheels" ? (
            <div className="mt-2 max-w-[160px]">
              <NumberInput label="Plinth height" value={item.plinthHeightCm} unit="cm" min={4} max={60} onChange={(v) => onItemChange({ plinthHeightCm: v })} />
            </div>
          ) : null}
        </div>

        {/* Footrail (Explicit Yes / No + Length) */}
        <div className="border-t border-line/70 pt-3 space-y-2">
          <YesNoChoice
            label="Is there a stainless / metal footrail?"
            value={item.footrailMeters > 0}
            noLabel="No footrail"
            yesLabel="Yes, add footrail"
            onChange={(yes) =>
              onItemChange({
                footrailMeters: yes ? Math.max(0.5, item.footrailMeters || Math.round((item.widthCm / 100) * 2) / 2) : 0,
              })
            }
          />
          {item.footrailMeters > 0 ? (
            <div className="space-y-2 rounded-xl border border-line bg-raised/30 p-3">
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <NumberInput
                    label="Footrail length"
                    value={item.footrailMeters}
                    unit="m"
                    min={0.5}
                    max={50}
                    step={0.5}
                    onChange={(v) => onItemChange({ footrailMeters: v })}
                  />
                </div>
                <div className="flex gap-1 pb-0.5">
                  {[1, 1.5, 2, 3].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onItemChange({ footrailMeters: m })}
                      className={`rounded-lg border px-2 py-1.5 font-mono text-[11px] font-medium ${
                        item.footrailMeters === m
                          ? "border-accent bg-accent-soft text-accent"
                          : "border-line bg-bg text-muted hover:text-ink"
                      }`}
                    >
                      {m}m
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-[11px] text-muted">
                Auto-includes stainless tube, mounting brackets ({Math.max(2, Math.ceil(item.footrailMeters / 1.2) + 1)} pcs) &amp; end fittings.
              </p>
            </div>
          ) : null}
        </div>

        {/* Front / Footer Branding */}
        <div className="border-t border-line/70 pt-3">
          <span className="mb-1.5 block text-[11px] font-semibold text-ink">Front / Footer branding</span>
          <PillGroup<SurfaceBrandingKind>
            columns={4}
            value={item.frontBranding}
            onChange={(next) => patchBranding("front", next)}
            options={BRANDING_OPTIONS}
          />
        </div>

        {/* Doors & Drawers */}
        <div className="border-t border-line/70 pt-3 space-y-2.5">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Stepper label="Storage doors" value={item.doorCount} max={20} onChange={(v) => onItemChange({ doorCount: v })} />
            <Stepper label="Drawers" value={item.drawerCount} max={20} onChange={(v) => onItemChange({ drawerCount: v })} />
          </div>

          {item.doorCount > 0 ? (
            <div>
              <span className="mb-1.5 block text-[11px] font-medium text-muted">Door latch / lock (soft-close hinges auto-added)</span>
              <PillGroup<DoorLatchKind>
                columns={3}
                value={item.doorLatch}
                onChange={(v) => onItemChange({ doorLatch: v })}
                options={[
                  { value: "push_chinese", label: "Push (Std)" },
                  { value: "push_italian", label: "Push (Italian)" },
                  { value: "lock", label: "Key lock" },
                ]}
              />
            </div>
          ) : null}

          {item.drawerCount > 0 ? (
            <div className="space-y-2 rounded-xl border border-line bg-raised/30 p-3">
              {slideOptions.length > 0 ? (
                <div className="space-y-1">
                  <span className="block text-[11px] font-medium text-muted">Drawer slide length</span>
                  <CustomSelect
                    ariaLabel="Drawer slide length"
                    value={item.drawerSlideItemId}
                    options={slideOptions}
                    onChange={(nextId) => onItemChange({ drawerSlideItemId: nextId })}
                  />
                </div>
              ) : null}
              <ToggleChip label="Add locks to drawers" checked={item.drawerLocks} onChange={(v) => onItemChange({ drawerLocks: v })} />
            </div>
          ) : null}
        </div>
      </StepCard>

      {/* 8. LIGHTING, PRINT FINISH, TV & FLOORING */}
      <StepCard
        stepNumber={8}
        stepId="lighting_extras"
        icon={Lightbulb}
        title="Lighting, TV & Extras"
        summary={extrasSummary}
        done={answered.has("lighting_extras")}
        open={openStep === "lighting_extras"}
        onToggle={() => toggle("lighting_extras")}
        onConfirm={() => onConfirmStep("lighting_extras")}
      >
        {/* Print finish selector when any surface has print */}
        <div className="space-y-2 rounded-xl border border-line bg-raised/30 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink">
              <Paintbrush size={12.5} className="text-accent" aria-hidden="true" />
              Print media &amp; extra graphics
            </span>
            <span className="font-mono text-[11px] font-semibold text-accent">{printM2} m² total</span>
          </div>
          {anyPrint ? (
            <CustomSelect
              ariaLabel="Print media finish"
              value={item.printType}
              options={PRINT_MEDIA_OPTIONS}
              onChange={(next) => onItemChange({ printType: next as PrintType })}
            />
          ) : (
            <p className="text-[11px] text-muted">No surface print selected yet. Add extra print area below if needed.</p>
          )}
          <NumberInput
            label="Extra print area (optional)"
            value={item.printExtraM2}
            unit="m²"
            min={0}
            max={500}
            step={0.25}
            onChange={(v) => onItemChange({ printExtraM2: v, ...(v > 0 ? { printEnabled: true } : {}) })}
          />
        </div>

        {/* LED Lighting */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-ink">Lighting &amp; Electrical</span>
            {ledM > 0 ? (
              <span className="rounded-full bg-accent-soft px-2 py-0.5 font-mono text-[10.5px] font-semibold text-accent">
                {ledM} m LED · Driver auto-sized
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <ToggleChip
              label="Header LED"
              disabled={item.headerKind === "none"}
              title={item.headerKind === "none" ? "Add a header in Step 4 first" : undefined}
              checked={item.ledHeader}
              onChange={(v) => onItemChange({ ledHeader: v })}
            />
            <ToggleChip
              label="Under-shelf LED"
              disabled={item.shelfCount === 0}
              title={item.shelfCount === 0 ? "Add shelves in Step 5 first" : undefined}
              checked={item.ledUnderShelves}
              onChange={(v) => onItemChange({ ledUnderShelves: v })}
            />
            <ToggleChip
              label="Indirect floor LED"
              disabled={!item.floorEnabled}
              title={!item.floorEnabled ? "Enable flooring below first" : undefined}
              checked={item.ledFloorIndirect}
              onChange={(v) => onItemChange({ ledFloorIndirect: v })}
            />
            <ToggleChip label="12V Dimmer" checked={item.includeDimmer} onChange={(v) => onItemChange({ includeDimmer: v })} />
          </div>

          {ledM > 0 ? (
            <div>
              <span className="mb-1.5 block text-[11px] font-medium text-muted">LED aluminium profile</span>
              <PillGroup<LedProfileKind>
                columns={4}
                value={item.ledProfileKind}
                onChange={(v) => onItemChange({ ledProfileKind: v })}
                options={[
                  { value: "surface", label: "Surface" },
                  { value: "recessed", label: "Recessed" },
                  { value: "alu_12x7", label: "12×7 mm" },
                  { value: "none", label: "No profile" },
                ]}
              />
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-2">
            <NumberInput label="Extra LED strip" value={item.ledExtraMeters} unit="m" min={0} max={500} step={0.5} onChange={(v) => onItemChange({ ledExtraMeters: v })} />
            <NumberInput label="Neon flex" value={item.neonMeters} unit="m" min={0} max={200} step={0.5} onChange={(v) => onItemChange({ neonMeters: v })} />
            <Stepper label="Spotlights" value={item.spotlightCount} max={100} onChange={(v) => onItemChange({ spotlightCount: v })} />
            <Stepper label="T5 tubes" value={item.t5TubeCount} max={100} onChange={(v) => onItemChange({ t5TubeCount: v })} />
          </div>
        </div>

        {/* TV / Screen */}
        <div className="border-t border-line/70 pt-3 space-y-2">
          <YesNoChoice
            label="TV / Display screen? (auto-includes mount, HDMI & player)"
            value={item.tvCount > 0}
            noLabel="No TV"
            yesLabel="Yes, add TV"
            onChange={(yes) => onItemChange({ tvCount: yes ? Math.max(1, item.tvCount || 1) : 0 })}
          />
          {item.tvCount > 0 ? (
            <Stepper label="Number of screens" value={item.tvCount} min={1} max={20} onChange={(v) => onItemChange({ tvCount: v })} />
          ) : null}
        </div>

        {/* Flooring */}
        <div className="border-t border-line/70 pt-3 space-y-2">
          <span className="block text-[11px] font-semibold text-ink">Flooring / Platform</span>
          <PillGroup<string>
            columns={3}
            value={!item.floorEnabled ? "none" : item.floorKind}
            onChange={(v) => {
              if (v === "none") onItemChange({ floorEnabled: false });
              else onItemChange({ floorEnabled: true, floorKind: v as "carpet" | "raised_platform" });
            }}
            options={[
              { value: "none", label: "No floor" },
              { value: "carpet", label: "Carpet" },
              { value: "raised_platform", label: "Raised MDF" },
            ]}
          />
          {item.floorEnabled && item.floorKind === "raised_platform" ? (
            <div className="max-w-[170px]">
              <NumberInput label="Platform elevation" value={item.floorElevationCm} unit="cm" min={2} max={50} onChange={(v) => onItemChange({ floorElevationCm: v })} />
            </div>
          ) : null}
        </div>

        {/* Steel, Plexi cover, Electrical */}
        <div className="border-t border-line/70 pt-3 space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <NumberInput label="Steel support frame" value={item.steelFrameKg} unit="kg" min={0} max={5000} step={5} onChange={(v) => onItemChange({ steelFrameKg: v })} />
            <Stepper label="Power strips" value={item.powerStripCount} max={20} onChange={(v) => onItemChange({ powerStripCount: v })} />
          </div>
          <div className="flex flex-wrap gap-1.5">
            <ToggleChip label="Clear plexi cover box (4 mm)" checked={item.plexiTopBox} onChange={(v) => onItemChange({ plexiTopBox: v })} />
            <ToggleChip label="Electrical breaker" checked={item.includeBreaker} onChange={(v) => onItemChange({ includeBreaker: v })} />
          </div>
        </div>
      </StepCard>

      {/* 9. LABOR, WRAPPING & DELIVERY (Job-wide) */}
      <StepCard
        stepNumber={9}
        stepId="delivery_labor"
        icon={Truck}
        title="Labor, Wrapping & Delivery"
        summary={deliverySummary}
        done={config.deliveryConfirmed}
        open={openStep === "delivery_labor"}
        isLast
        onToggle={() => toggle("delivery_labor")}
        onConfirm={() => onConfirmStep("delivery_labor")}
      >
        <div>
          <span className="mb-1.5 block text-[11px] font-semibold text-ink">Hardware &amp; consumables pack</span>
          <PillGroup<HardwarePack>
            columns={4}
            value={config.hardwarePack}
            onChange={(v) => onConfigChange({ hardwarePack: v })}
            options={[
              { value: "none", label: "None" },
              { value: "light", label: "Light", hint: "Signage" },
              { value: "standard", label: "Standard", hint: "1–2 stands" },
              { value: "heavy", label: "Heavy", hint: "Booth / bulk" },
            ]}
          />
        </div>

        <div className="space-y-2 rounded-xl border border-line bg-raised/30 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink">Workshop labor hours</span>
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
            <div className="grid grid-cols-2 gap-1.5 text-[11px] text-muted sm:grid-cols-3">
              <span>Carpentry: <strong className="font-mono text-ink">{suggestedLabor.workshopHours} h</strong></span>
              <span>Painting: <strong className="font-mono text-ink">{suggestedLabor.paintHours} h</strong></span>
              <span>CNC: <strong className="font-mono text-ink">{suggestedLabor.cncHours} h</strong></span>
              <span>Laser: <strong className="font-mono text-ink">{suggestedLabor.laserHours} h</strong></span>
              <span>Artwork: <strong className="font-mono text-ink">{suggestedLabor.artworkHours} h</strong></span>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <NumberInput label="Carpentry" value={config.workshopHours} unit="h" max={2000} step={0.5} onChange={(v) => onConfigChange({ workshopHours: v })} />
              <NumberInput label="Painting" value={config.paintHours} unit="h" max={2000} step={0.5} onChange={(v) => onConfigChange({ paintHours: v })} />
              <NumberInput label="CNC" value={config.cncHours} unit="h" max={500} step={0.5} onChange={(v) => onConfigChange({ cncHours: v })} />
              <NumberInput label="Laser" value={config.laserHours} unit="h" max={500} step={0.5} onChange={(v) => onConfigChange({ laserHours: v })} />
              <NumberInput label="Artwork" value={config.artworkHours} unit="h" max={500} step={0.5} onChange={(v) => onConfigChange({ artworkHours: v })} />
            </div>
          )}
        </div>

        {/* Delivery location (Beirut vs Out of Beirut -> City) + Editable delivery rate + Lead time */}
        <div className="space-y-2.5 rounded-xl border border-line bg-raised/30 p-3">
          <div>
            <span className="mb-1.5 block text-[11px] font-semibold text-ink">Delivery location</span>
            <PillGroup<DeliveryZone>
              columns={2}
              value={config.deliveryZone}
              onChange={(zone) =>
                onConfigChange({
                  deliveryZone: zone,
                  ...(zone === "beirut"
                    ? { deliveryCity: "" }
                    : { deliveryCity: config.deliveryCity || LEBANON_CITIES[0] }),
                })
              }
              options={[
                { value: "beirut", label: "Beirut", hint: "Standard local delivery" },
                { value: "out_of_beirut", label: "Out of Beirut", hint: "Choose a city" },
              ]}
            />
          </div>

          {config.deliveryZone === "out_of_beirut" ? (
            <div className="space-y-2">
              <div className="space-y-1">
                <span className="block text-[11px] font-medium text-muted">Choose a city / region</span>
                <CustomSelect
                  ariaLabel="Delivery city outside Beirut"
                  searchPlaceholder="Search city or region…"
                  value={
                    LEBANON_CITIES.includes(config.deliveryCity as (typeof LEBANON_CITIES)[number])
                      ? config.deliveryCity
                      : "Other city"
                  }
                  options={cityOptions}
                  onChange={(city) =>
                    onConfigChange({
                      deliveryCity: city === "Other city" ? "" : city,
                    })
                  }
                />
              </div>
              {!LEBANON_CITIES.includes(config.deliveryCity as (typeof LEBANON_CITIES)[number]) ||
              config.deliveryCity === "Other city" ? (
                <input
                  type="text"
                  value={config.deliveryCity === "Other city" ? "" : config.deliveryCity}
                  onChange={(event) => onConfigChange({ deliveryCity: event.target.value })}
                  placeholder="Type city / area name…"
                  className="field py-1.5 text-xs"
                />
              ) : null}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Stepper label="Truck trips" value={config.transportTrips} max={50} onChange={(v) => onConfigChange({ transportTrips: v })} />
            {canReadPrices ? (
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-muted">Delivery rate / trip</span>
                  {config.deliveryCustomPriceCents !== undefined ? (
                    <button
                      type="button"
                      onClick={() => onConfigChange({ deliveryCustomPriceCents: undefined })}
                      className="text-[10px] font-medium text-accent hover:underline"
                    >
                      Reset ({formatPrice(defaultTransportCents, true)})
                    </button>
                  ) : null}
                </div>
                <div className="relative mt-1 flex items-center">
                  <span className="pointer-events-none absolute left-2.5 font-mono text-xs text-subtle">$</span>
                  <input
                    type="number"
                    min={0}
                    step={5}
                    value={Math.round((config.deliveryCustomPriceCents ?? defaultTransportCents) / 100)}
                    onChange={(event) => {
                      const val = Number(event.target.value);
                      if (!Number.isFinite(val) || val < 0) return;
                      onConfigChange({ deliveryCustomPriceCents: Math.round(val * 100) });
                    }}
                    className="field py-1.5 pr-3 pl-6 font-mono text-xs tabular-nums"
                  />
                </div>
              </div>
            ) : null}
          </div>

          <div className="border-t border-line/70 pt-2.5">
            <div className="flex items-end justify-between gap-2">
              <div className="max-w-[190px] flex-1">
                <NumberInput
                  label="Delivery time frame (upon approval)"
                  value={config.productionDays}
                  unit="days"
                  min={1}
                  max={365}
                  onChange={(v) => onConfigChange({ productionDays: Math.max(1, Math.round(v)) })}
                />
              </div>
              <div className="flex gap-1 pb-0.5">
                {[7, 10, 15, 20].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => onConfigChange({ productionDays: d })}
                    className={`rounded-lg border px-2 py-1.5 font-mono text-[11px] font-medium ${
                      config.productionDays === d
                        ? "border-accent bg-accent-soft text-accent"
                        : "border-line bg-bg text-muted hover:text-ink"
                    }`}
                  >
                    {d}d
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Stepper label="Stretch wrap" value={config.wrappingRolls} max={100} unit="roll" onChange={(v) => onConfigChange({ wrappingRolls: v })} />
          <Stepper label="Bubble wrap" value={config.bubbleWrapRolls} max={100} unit="roll" onChange={(v) => onConfigChange({ bubbleWrapRolls: v })} />
          <Stepper label="Packaging sets" value={config.packagingSets} max={100} onChange={(v) => onConfigChange({ packagingSets: v })} />
          <Stepper label="Site visit" value={config.siteVisitCount} max={50} onChange={(v) => onConfigChange({ siteVisitCount: v })} />
          <Stepper label="Install (hrs)" value={config.installHours} max={500} step={1} unit="h" onChange={(v) => onConfigChange({ installHours: v })} />
          <Stepper label="Dismantle (hrs)" value={config.dismantleHours} max={500} step={1} unit="h" onChange={(v) => onConfigChange({ dismantleHours: v })} />
          <Stepper label="Electrician (hrs)" value={config.electricianHours} max={500} step={1} unit="h" onChange={(v) => onConfigChange({ electricianHours: v })} />
        </div>
      </StepCard>
    </div>
  );
}
