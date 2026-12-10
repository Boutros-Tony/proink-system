"use client";

import {
  Box,
  ChevronDown,
  HardHat,
  Image as ImageIcon,
  LayoutGrid,
  Lightbulb,
  Minus,
  Plus,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { NumberField, SelectField } from "@/components/workspace/fields";
import {
  ledMetersForItem,
  printAreaM2ForItem,
  type SuggestedLabor,
} from "@/lib/manual-pricing/compile";
import type {
  BackKind,
  DoorLatchKind,
  FloorKind,
  HardwarePack,
  HeaderKind,
  LedProfileKind,
  LettersKind,
  ManualItemConfig,
  ManualQuoteConfig,
  PlinthKind,
  PrintType,
  ShelfEdgeKind,
} from "@/lib/manual-pricing/schema";
import type { PriceBook } from "@/lib/systems/materials";
import type { PartMaterial } from "@/lib/systems/modular/schema";

/* --- Reusable tactile controls ------------------------------------------------------------- */

function Card({
  icon: Icon,
  title,
  summary,
  defaultOpen = false,
  children,
}: {
  icon: LucideIcon;
  title: string;
  summary: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="overflow-hidden rounded-xl border border-line bg-panel shadow-soft">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-raised/45"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-accent-line/60 bg-accent-soft/80 text-accent">
            <Icon size={13} strokeWidth={2.1} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[12.5px] font-semibold tracking-tight text-ink">{title}</p>
            <p className="truncate text-[11px] text-muted">{summary}</p>
          </div>
        </div>
        <ChevronDown
          size={14}
          strokeWidth={2.2}
          aria-hidden="true"
          className={`shrink-0 text-subtle transition-transform duration-150 ${open ? "rotate-180 text-accent" : ""}`}
        />
      </button>
      {open ? <div className="space-y-3.5 border-t border-line px-3.5 py-3.5">{children}</div> : null}
    </section>
  );
}

function PillGroup<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string; hint?: string }[];
  onChange: (next: T) => void;
}) {
  return (
    <div>
      <p className="mb-1.5 text-[11px] font-semibold text-muted">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {options.map((opt) => {
          const active = value === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              title={opt.hint}
              onClick={() => onChange(opt.id)}
              className={`rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition-colors ${
                active
                  ? "border-accent bg-accent-soft text-accent shadow-soft"
                  : "border-line bg-bg text-muted hover:border-line-strong hover:bg-raised/60 hover:text-ink"
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  detail,
  checked,
  onChange,
}: {
  label: string;
  detail?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 rounded-lg border border-line bg-bg/70 px-3 py-2 text-left transition-colors hover:border-line-strong hover:bg-raised/40"
    >
      <span className="min-w-0">
        <span className="block text-xs font-medium text-ink">{label}</span>
        {detail ? <span className="block text-[10.5px] text-muted">{detail}</span> : null}
      </span>
      <span
        aria-hidden="true"
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? "bg-accent" : "bg-line-strong"}`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow-soft transition-transform ${checked ? "translate-x-4" : ""}`}
        />
      </span>
    </button>
  );
}

function Stepper({
  label,
  value,
  min = 0,
  max = 500,
  step = 1,
  suffix,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  onChange: (next: number) => void;
}) {
  const clamp = (n: number) => Math.max(min, Math.min(max, Math.round(n * 100) / 100));
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-bg/70 px-2.5 py-1.5">
      <span className="min-w-0 truncate text-xs font-medium text-ink">{label}</span>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          disabled={value <= min}
          aria-label={`Decrease ${label}`}
          onClick={() => onChange(clamp(value - step))}
          className="flex h-6 w-6 items-center justify-center rounded-md border border-line bg-panel text-muted transition-colors hover:bg-raised hover:text-ink disabled:opacity-35"
        >
          <Minus size={11.5} strokeWidth={2.4} aria-hidden="true" />
        </button>
        <span className="min-w-[3rem] text-center font-mono text-xs font-semibold text-ink tabular-nums">
          {value}
          {suffix ? <span className="ml-0.5 font-sans text-[10.5px] font-normal text-muted">{suffix}</span> : null}
        </span>
        <button
          type="button"
          disabled={value >= max}
          aria-label={`Increase ${label}`}
          onClick={() => onChange(clamp(value + step))}
          className="flex h-6 w-6 items-center justify-center rounded-md border border-line bg-panel text-muted transition-colors hover:bg-raised hover:text-ink disabled:opacity-35"
        >
          <Plus size={11.5} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

const BODY_MATERIAL_OPTIONS: { id: PartMaterial; label: string; defaultThickness: number }[] = [
  { id: "paint", label: "Painted MDF", defaultThickness: 17 },
  { id: "mdf", label: "Raw MDF", defaultThickness: 17 },
  { id: "laminate", label: "Melamine (Lamica)", defaultThickness: 18 },
  { id: "wood", label: "Plywood", defaultThickness: 18 },
  { id: "glass", label: "Acrylic / PVC", defaultThickness: 5 },
];

const THICKNESS_PRESETS = [6, 10, 12, 17, 18, 30];

const BACK_OPTIONS: { id: BackKind; label: string }[] = [
  { id: "mdf_6", label: "MDF 6 mm" },
  { id: "same_board", label: "Same board" },
  { id: "metal_perforated", label: "Perforated metal" },
  { id: "none", label: "Open / none" },
];

const PLINTH_OPTIONS: { id: PlinthKind; label: string }[] = [
  { id: "flush", label: "Flush plinth" },
  { id: "setback", label: "Toe-kick" },
  { id: "feet", label: "Levelling feet" },
  { id: "wheels", label: "Wheels" },
  { id: "none", label: "None" },
];

const SHELF_EDGE_OPTIONS: { id: ShelfEdgeKind; label: string; hint?: string }[] = [
  { id: "none", label: "None" },
  { id: "plexi_polycarbonate", label: "Plexi 2mm + Polycarb pocket", hint: "ProInk standard price tag holder" },
  { id: "data_strip", label: "Data strip (130 cm)" },
  { id: "printed_plexi_strip", label: "Printed plexi strip + tape" },
  { id: "alu_price_rail", label: "Alu price rail" },
];

const DOOR_LATCH_OPTIONS: { id: DoorLatchKind; label: string }[] = [
  { id: "push_chinese", label: "Push latch" },
  { id: "push_italian", label: "Italian push latch" },
  { id: "lock", label: "Handle + lock" },
];

const HEADER_OPTIONS: { id: HeaderKind; label: string }[] = [
  { id: "none", label: "No header" },
  { id: "flat_board", label: "Flat header" },
  { id: "lightbox", label: "Backlit lightbox" },
];

const LETTERS_OPTIONS: { id: LettersKind; label: string }[] = [
  { id: "none", label: "None" },
  { id: "flat_cut", label: "Flat-cut 3D" },
  { id: "embossed_2d", label: "2D Embossed (MDF+Plexi)" },
  { id: "built_up", label: "Built-up 3D" },
];

const PRINT_OPTIONS: { id: PrintType; label: string }[] = [
  { id: "vinyl_laminated", label: "Vinyl + Lamination" },
  { id: "vinyl_only", label: "Vinyl / Sticker" },
  { id: "direct_plexi", label: "Direct UV on Plexi" },
  { id: "direct_pvc", label: "Direct UV on PVC" },
  { id: "backlit", label: "Backlit visual" },
];

const LED_PROFILE_OPTIONS: { id: LedProfileKind; label: string }[] = [
  { id: "surface", label: "Surface profile" },
  { id: "recessed", label: "Recessed profile" },
  { id: "alu_12x7", label: "Alu 12×7 mm" },
  { id: "none", label: "Strip only" },
];

const FLOOR_OPTIONS: { id: FloorKind; label: string }[] = [
  { id: "raised_platform", label: "Raised MDF platform" },
  { id: "carpet", label: "Carpet" },
];

const HARDWARE_PACK_OPTIONS: { id: HardwarePack; label: string }[] = [
  { id: "none", label: "None" },
  { id: "light", label: "Light" },
  { id: "standard", label: "Standard" },
  { id: "heavy", label: "Heavy" },
];

export function ItemSections({
  item,
  config,
  priceBook,
  suggestedLabor,
  onItemChange,
  onConfigChange,
}: {
  item: ManualItemConfig;
  config: ManualQuoteConfig;
  priceBook: PriceBook;
  suggestedLabor: SuggestedLabor;
  onItemChange: (patch: Partial<ManualItemConfig>) => void;
  onConfigChange: (patch: Partial<ManualQuoteConfig>) => void;
}) {
  const hookItems = useMemo(
    () => priceBook.items.filter((entry) => entry.id.startsWith("hook-")),
    [priceBook.items],
  );
  const slideItems = useMemo(
    () => priceBook.items.filter((entry) => entry.id.startsWith("slide-")),
    [priceBook.items],
  );
  const letterSheets = useMemo(
    () =>
      priceBook.materials.filter(
        (mat) =>
          mat.id.startsWith("acrylic-") ||
          mat.id.startsWith("pvc-") ||
          mat.id.startsWith("foam-board-") ||
          mat.id.startsWith("mdf-17") ||
          mat.id.startsWith("mdf-10"),
      ),
    [priceBook.materials],
  );
  const specialSheets = useMemo(
    () => priceBook.materials.filter((mat) => mat.unit === "board"),
    [priceBook.materials],
  );

  const printM2 = printAreaM2ForItem(item);
  const ledMeters = ledMetersForItem(item);

  const bodySummary = item.includeBody
    ? `${item.widthCm} × ${item.depthCm} × ${item.heightCm} cm · ${BODY_MATERIAL_OPTIONS.find((m) => m.id === item.bodyMaterial)?.label ?? item.bodyMaterial} ${item.bodyThicknessMm} mm`
    : `${item.widthCm} × ${item.depthCm} × ${item.heightCm} cm · No full carcass`;

  const shelvesParts: string[] = [];
  if (item.shelfCount > 0) shelvesParts.push(`${item.shelfCount} shelves`);
  if (item.hookCount > 0) shelvesParts.push(`${item.hookCount} hooks`);
  if (item.doorCount > 0) shelvesParts.push(`${item.doorCount} doors`);
  if (item.drawerCount > 0) shelvesParts.push(`${item.drawerCount} drawers`);
  const shelvesSummary = shelvesParts.length > 0 ? shelvesParts.join(" · ") : "None added";

  const headerParts: string[] = [];
  if (item.headerKind !== "none") headerParts.push(item.headerKind === "lightbox" ? `Lightbox ${item.headerHeightCm} cm` : `Header ${item.headerHeightCm} cm`);
  if (item.lettersKind !== "none") headerParts.push(`${LETTERS_OPTIONS.find((l) => l.id === item.lettersKind)?.label}${item.lettersLit ? " (lit)" : ""}`);
  const headerSummary = headerParts.length > 0 ? headerParts.join(" · ") : "No header or 3D letters";

  const printSummary =
    printM2 > 0
      ? `${printM2} m² · ${PRINT_OPTIONS.find((p) => p.id === item.printType)?.label ?? item.printType}`
      : "No printing selected";

  const lightingParts: string[] = [];
  if (ledMeters > 0) lightingParts.push(`${ledMeters} m LED + driver`);
  if (item.spotlightCount > 0) lightingParts.push(`${item.spotlightCount} spots`);
  if (item.tvCount > 0) lightingParts.push(`${item.tvCount} TV`);
  if (item.floorEnabled) lightingParts.push(item.floorKind === "raised_platform" ? "Raised floor" : "Carpet");
  if (item.footrailMeters > 0) lightingParts.push(`${item.footrailMeters} m footrail`);
  const lightingSummary = lightingParts.length > 0 ? lightingParts.join(" · ") : "None added";

  const activeLabor = config.laborAuto ? suggestedLabor : config;
  const totalLaborHours =
    activeLabor.workshopHours + activeLabor.paintHours + activeLabor.cncHours + activeLabor.laserHours + activeLabor.artworkHours;
  const laborSummary = `${totalLaborHours} h workshop${config.transportTrips > 0 ? ` · ${config.transportTrips} trip` : ""}${config.installHours > 0 ? ` · ${config.installHours} h install` : ""}`;

  function editLaborHour(field: keyof SuggestedLabor, value: number) {
    if (config.laborAuto) {
      onConfigChange({
        laborAuto: false,
        workshopHours: suggestedLabor.workshopHours,
        paintHours: suggestedLabor.paintHours,
        cncHours: suggestedLabor.cncHours,
        laserHours: suggestedLabor.laserHours,
        artworkHours: suggestedLabor.artworkHours,
        [field]: value,
      });
    } else {
      onConfigChange({ [field]: value });
    }
  }

  return (
    <div className="space-y-2.5">
      {/* 1. Dimensions & Body */}
      <Card icon={Box} title="Dimensions & body (cm)" summary={bodySummary} defaultOpen>
        <div className="grid grid-cols-3 gap-2">
          <NumberField
            label="Width"
            prefix="W"
            suffix="cm"
            value={item.widthCm}
            step={5}
            onCommit={(widthCm) => onItemChange({ widthCm: Math.max(10, Math.min(2000, widthCm)) })}
          />
          <NumberField
            label="Depth"
            prefix="D"
            suffix="cm"
            value={item.depthCm}
            step={5}
            onCommit={(depthCm) => onItemChange({ depthCm: Math.max(5, Math.min(2000, depthCm)) })}
          />
          <NumberField
            label="Height"
            prefix="H"
            suffix="cm"
            value={item.heightCm}
            step={5}
            onCommit={(heightCm) => onItemChange({ heightCm: Math.max(10, Math.min(1000, heightCm)) })}
          />
        </div>

        <ToggleRow
          label="Build wooden / MDF body"
          detail="Sides, top, base, back panel & plinth cut from boards"
          checked={item.includeBody}
          onChange={(includeBody) => onItemChange({ includeBody })}
        />

        <PillGroup
          label="Main board material"
          value={item.bodyMaterial}
          options={BODY_MATERIAL_OPTIONS.map((m) => ({ id: m.id, label: m.label }))}
          onChange={(bodyMaterial) => {
            const found = BODY_MATERIAL_OPTIONS.find((m) => m.id === bodyMaterial);
            onItemChange({
              bodyMaterial,
              bodyMaterialId: undefined,
              bodyThicknessMm: found?.defaultThickness ?? item.bodyThicknessMm,
              shelfMaterial: bodyMaterial,
              shelfThicknessMm: found?.defaultThickness ?? item.shelfThicknessMm,
            });
          }}
        />

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <p className="mb-1.5 text-[11px] font-semibold text-muted">Board thickness (mm)</p>
            <div className="flex flex-wrap gap-1">
              {THICKNESS_PRESETS.map((mm) => (
                <button
                  key={mm}
                  type="button"
                  aria-pressed={item.bodyThicknessMm === mm}
                  onClick={() => onItemChange({ bodyThicknessMm: mm, shelfThicknessMm: mm })}
                  className={`rounded-md border px-2 py-1 font-mono text-[11px] font-medium transition-colors ${
                    item.bodyThicknessMm === mm
                      ? "border-accent bg-accent-soft text-accent"
                      : "border-line bg-bg text-muted hover:border-line-strong hover:text-ink"
                  }`}
                >
                  {mm}
                </button>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="mb-1.5 block text-[11px] font-semibold text-muted">Specific sheet (optional)</span>
            <SelectField
              compact
              value={item.bodyMaterialId ?? ""}
              onChange={(event) => {
                const nextId = event.target.value || undefined;
                const found = nextId ? specialSheets.find((s) => s.id === nextId) : undefined;
                onItemChange({
                  bodyMaterialId: nextId,
                  ...(found?.thicknessMm ? { bodyThicknessMm: found.thicknessMm } : {}),
                });
              }}
            >
              <option value="">Auto-pick best board</option>
              {specialSheets.map((sheet) => (
                <option key={sheet.id} value={sheet.id}>
                  {sheet.name}
                </option>
              ))}
            </SelectField>
          </label>
        </div>

        {item.includeBody ? (
          <>
            <PillGroup label="Back panel" value={item.backKind} options={BACK_OPTIONS} onChange={(backKind) => onItemChange({ backKind })} />

            <div className="grid grid-cols-2 gap-2">
              <Stepper label="Side panels" value={item.sideCount} min={0} max={2} onChange={(sideCount) => onItemChange({ sideCount })} />
              <ToggleRow label="CNC curved / shaped" checked={item.shapedSides} onChange={(shapedSides) => onItemChange({ shapedSides })} />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <ToggleRow label="Top panel" checked={item.includeTop} onChange={(includeTop) => onItemChange({ includeTop })} />
              <ToggleRow label="Base panel" checked={item.includeBase} onChange={(includeBase) => onItemChange({ includeBase })} />
            </div>

            <PillGroup label="Base / Plinth" value={item.plinthKind} options={PLINTH_OPTIONS} onChange={(plinthKind) => onItemChange({ plinthKind })} />

            {item.plinthKind !== "none" && item.plinthKind !== "wheels" ? (
              <Stepper
                label="Plinth height"
                value={item.plinthHeightCm}
                min={4}
                max={40}
                step={2}
                suffix="cm"
                onChange={(plinthHeightCm) => onItemChange({ plinthHeightCm })}
              />
            ) : null}
          </>
        ) : item.preset === "dressing" ? (
          <Stepper label="Cladding side panels" value={item.sideCount} min={0} max={2} onChange={(sideCount) => onItemChange({ sideCount })} />
        ) : null}
      </Card>

      {/* 2. Shelves, Hooks & Storage */}
      <Card icon={LayoutGrid} title="Shelves, hooks & storage" summary={shelvesSummary} defaultOpen={item.shelfCount > 0 || item.hookCount > 0 || item.doorCount > 0}>
        <div className="grid grid-cols-2 gap-2">
          <Stepper label="Shelves" value={item.shelfCount} min={0} max={20} onChange={(shelfCount) => onItemChange({ shelfCount })} />
          {item.shelfCount > 0 ? (
            <Stepper
              label="Shelf depth"
              value={item.shelfDepthCm}
              min={10}
              max={120}
              step={5}
              suffix="cm"
              onChange={(shelfDepthCm) => onItemChange({ shelfDepthCm })}
            />
          ) : (
            <div />
          )}
        </div>

        {item.shelfCount > 0 ? (
          <PillGroup
            label="Shelf front / price edge"
            value={item.shelfEdge}
            options={SHELF_EDGE_OPTIONS}
            onChange={(shelfEdge) => onItemChange({ shelfEdge })}
          />
        ) : null}

        <div className="space-y-2 border-t border-line/70 pt-3">
          <Stepper label="Metal hooks" value={item.hookCount} min={0} max={300} step={5} onChange={(hookCount) => onItemChange({ hookCount })} />
          {item.hookCount > 0 && hookItems.length > 0 ? (
            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold text-muted">Hook type (Price Book)</span>
              <SelectField compact value={item.hookItemId} onChange={(e) => onItemChange({ hookItemId: e.target.value })}>
                {hookItems.map((hook) => (
                  <option key={hook.id} value={hook.id}>
                    {hook.name}
                  </option>
                ))}
              </SelectField>
            </label>
          ) : null}
        </div>

        <div className="space-y-2 border-t border-line/70 pt-3">
          <div className="grid grid-cols-2 gap-2">
            <Stepper label="Hinged doors" value={item.doorCount} min={0} max={10} onChange={(doorCount) => onItemChange({ doorCount })} />
            <Stepper label="Drawers" value={item.drawerCount} min={0} max={10} onChange={(drawerCount) => onItemChange({ drawerCount })} />
          </div>

          {item.doorCount > 0 ? (
            <PillGroup
              label="Door latch / lock (soft-close hinges added auto)"
              value={item.doorLatch}
              options={DOOR_LATCH_OPTIONS}
              onChange={(doorLatch) => onItemChange({ doorLatch })}
            />
          ) : null}

          {item.drawerCount > 0 ? (
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="mb-1 block text-[11px] font-semibold text-muted">Drawer slide</span>
                <SelectField compact value={item.drawerSlideItemId} onChange={(e) => onItemChange({ drawerSlideItemId: e.target.value })}>
                  {slideItems.map((slide) => (
                    <option key={slide.id} value={slide.id}>
                      {slide.name.replace("Telescopic drawer slide, soft-close, ", "")}
                    </option>
                  ))}
                </SelectField>
              </label>
              <div className="flex items-end">
                <ToggleRow label="Drawer locks" checked={item.drawerLocks} onChange={(drawerLocks) => onItemChange({ drawerLocks })} />
              </div>
            </div>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-2 border-t border-line/70 pt-3">
          <Stepper label="Shelf talkers" value={item.shelfTalkerCount} min={0} max={100} onChange={(shelfTalkerCount) => onItemChange({ shelfTalkerCount })} />
          <Stepper label="Wobblers" value={item.wobblerCount} min={0} max={100} onChange={(wobblerCount) => onItemChange({ wobblerCount })} />
        </div>
      </Card>

      {/* 3. Header & 3D Letters */}
      <Card icon={Sparkles} title="Header & 3D letters" summary={headerSummary} defaultOpen={item.preset === "signage" || item.lettersKind !== "none"}>
        <PillGroup label="Header / topper" value={item.headerKind} options={HEADER_OPTIONS} onChange={(headerKind) => onItemChange({ headerKind })} />

        {item.headerKind !== "none" ? (
          <Stepper
            label="Header height"
            value={item.headerHeightCm}
            min={10}
            max={120}
            step={5}
            suffix="cm"
            onChange={(headerHeightCm) => onItemChange({ headerHeightCm })}
          />
        ) : null}

        <div className="space-y-3 border-t border-line/70 pt-3">
          <PillGroup
            label="3D Letters / Embossed logo"
            value={item.lettersKind}
            options={LETTERS_OPTIONS}
            onChange={(lettersKind) => onItemChange({ lettersKind })}
          />

          {item.lettersKind !== "none" ? (
            <>
              {item.lettersKind !== "built_up" && letterSheets.length > 0 ? (
                <label className="block">
                  <span className="mb-1 block text-[11px] font-semibold text-muted">3D letter sheet material</span>
                  <SelectField compact value={item.lettersMaterialId} onChange={(e) => onItemChange({ lettersMaterialId: e.target.value })}>
                    {letterSheets.map((sheet) => (
                      <option key={sheet.id} value={sheet.id}>
                        {sheet.name}
                      </option>
                    ))}
                  </SelectField>
                </label>
              ) : null}

              <div className="grid grid-cols-3 gap-2">
                <NumberField
                  label="Logo width"
                  prefix="W"
                  suffix="cm"
                  value={item.lettersWidthCm}
                  step={5}
                  onCommit={(lettersWidthCm) => onItemChange({ lettersWidthCm: Math.max(5, Math.min(1000, lettersWidthCm)) })}
                />
                <NumberField
                  label="Logo height"
                  prefix="H"
                  suffix="cm"
                  value={item.lettersHeightCm}
                  step={5}
                  onCommit={(lettersHeightCm) => onItemChange({ lettersHeightCm: Math.max(5, Math.min(300, lettersHeightCm)) })}
                />
                <NumberField
                  label="Letters count"
                  prefix="#"
                  value={item.lettersCount}
                  step={1}
                  onCommit={(lettersCount) => onItemChange({ lettersCount: Math.max(1, Math.min(100, Math.round(lettersCount))) })}
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <ToggleRow label="Backlit / LED" checked={item.lettersLit} onChange={(lettersLit) => onItemChange({ lettersLit })} />
                <ToggleRow label="Stand-offs" checked={item.lettersStandoffs} onChange={(lettersStandoffs) => onItemChange({ lettersStandoffs })} />
              </div>
            </>
          ) : null}
        </div>
      </Card>

      {/* 4. Printing & Branding */}
      <Card icon={ImageIcon} title="Printing & branding" summary={printSummary} defaultOpen={item.printEnabled}>
        <ToggleRow
          label="Include branding & print"
          detail={printM2 > 0 ? `Auto-calculated ${printM2} m² per unit` : "Pick faces below or enter m²"}
          checked={item.printEnabled}
          onChange={(printEnabled) => onItemChange({ printEnabled })}
        />

        {item.printEnabled ? (
          <>
            <PillGroup label="Print finish / media" value={item.printType} options={PRINT_OPTIONS} onChange={(printType) => onItemChange({ printType })} />

            <div>
              <p className="mb-1.5 text-[11px] font-semibold text-muted">Printed faces (auto-calculated from cm size)</p>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { key: "header", label: "Header" },
                    { key: "sides", label: "Left & Right sides" },
                    { key: "back", label: "Back wall" },
                    { key: "front", label: "Front / Footer" },
                    { key: "shelves", label: "Shelf strips" },
                  ] as const
                ).map(({ key, label }) => {
                  const active = item.printFaces[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        onItemChange({
                          printFaces: { ...item.printFaces, [key]: !active },
                        })
                      }
                      className={`rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition-colors ${
                        active
                          ? "border-accent bg-accent-soft text-accent shadow-soft"
                          : "border-line bg-bg text-muted hover:border-line-strong hover:text-ink"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <Stepper
              label="Extra print area"
              value={item.printExtraM2}
              min={0}
              max={200}
              step={0.5}
              suffix="m²"
              onChange={(printExtraM2) => onItemChange({ printExtraM2 })}
            />
          </>
        ) : null}
      </Card>

      {/* 5. Lighting, Electrical, Screens & Extras */}
      <Card icon={Lightbulb} title="Lighting, screens & extras" summary={lightingSummary}>
        <div className="space-y-2">
          <ToggleRow
            label="LED strip under shelves"
            detail={item.shelfCount > 0 ? `${item.shelfCount} shelves × ${(item.widthCm / 100).toFixed(2)} m` : "Add shelves first"}
            checked={item.ledUnderShelves}
            onChange={(ledUnderShelves) => onItemChange({ ledUnderShelves })}
          />
          <ToggleRow
            label="LED strip on header / logo"
            detail="Adds LED rolls + auto-sized power supply & cable"
            checked={item.ledHeader}
            onChange={(ledHeader) => onItemChange({ ledHeader })}
          />
          {item.floorEnabled ? (
            <ToggleRow
              label="Indirect LED under floor elevation"
              checked={item.ledFloorIndirect}
              onChange={(ledFloorIndirect) => onItemChange({ ledFloorIndirect })}
            />
          ) : null}
          <Stepper
            label="Extra LED strip"
            value={item.ledExtraMeters}
            min={0}
            max={200}
            step={1}
            suffix="m"
            onChange={(ledExtraMeters) => onItemChange({ ledExtraMeters })}
          />
        </div>

        {ledMeters > 0 ? (
          <>
            <PillGroup
              label={`LED aluminium profile (${ledMeters} m total · driver & wire added auto)`}
              value={item.ledProfileKind}
              options={LED_PROFILE_OPTIONS}
              onChange={(ledProfileKind) => onItemChange({ ledProfileKind })}
            />
            <ToggleRow label="12V Dimmer" checked={item.includeDimmer} onChange={(includeDimmer) => onItemChange({ includeDimmer })} />
          </>
        ) : null}

        <div className="grid grid-cols-2 gap-2 border-t border-line/70 pt-3">
          <Stepper label="Neon flex" value={item.neonMeters} min={0} max={100} step={1} suffix="m" onChange={(neonMeters) => onItemChange({ neonMeters })} />
          <Stepper label="Spotlights" value={item.spotlightCount} min={0} max={40} onChange={(spotlightCount) => onItemChange({ spotlightCount })} />
          <Stepper label="T5 tubes" value={item.t5TubeCount} min={0} max={40} onChange={(t5TubeCount) => onItemChange({ t5TubeCount })} />
          <Stepper label="Power strips" value={item.powerStripCount} min={0} max={20} onChange={(powerStripCount) => onItemChange({ powerStripCount })} />
        </div>

        <ToggleRow label="Breaker box" checked={item.includeBreaker} onChange={(includeBreaker) => onItemChange({ includeBreaker })} />

        <div className="space-y-2 border-t border-line/70 pt-3">
          <Stepper
            label="TV 55″ + mount + player"
            value={item.tvCount}
            min={0}
            max={10}
            onChange={(tvCount) => onItemChange({ tvCount })}
          />
          <ToggleRow
            label="Flooring / Raised platform"
            detail={`${((item.widthCm * item.depthCm) / 10000).toFixed(2)} m² footprint`}
            checked={item.floorEnabled}
            onChange={(floorEnabled) => onItemChange({ floorEnabled })}
          />
          {item.floorEnabled ? (
            <div className="space-y-2 rounded-lg border border-line bg-raised/35 p-2.5">
              <PillGroup label="Floor type" value={item.floorKind} options={FLOOR_OPTIONS} onChange={(floorKind) => onItemChange({ floorKind })} />
              {item.floorKind === "raised_platform" ? (
                <Stepper
                  label="Elevation height"
                  value={item.floorElevationCm}
                  min={4}
                  max={30}
                  step={2}
                  suffix="cm"
                  onChange={(floorElevationCm) => onItemChange({ floorElevationCm })}
                />
              ) : null}
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-2">
            <Stepper
              label="Footrail"
              value={item.footrailMeters}
              min={0}
              max={20}
              step={0.5}
              suffix="m"
              onChange={(footrailMeters) => onItemChange({ footrailMeters })}
            />
            <Stepper
              label="Steel frame"
              value={item.steelFrameKg}
              min={0}
              max={2000}
              step={10}
              suffix="kg"
              onChange={(steelFrameKg) => onItemChange({ steelFrameKg })}
            />
          </div>

          <ToggleRow
            label="Clear plexi cover box on top"
            detail="4 mm acrylic 5-sided display box + acrylic glue (for glorifiers)"
            checked={item.plexiTopBox}
            onChange={(plexiTopBox) => onItemChange({ plexiTopBox })}
          />
        </div>
      </Card>

      {/* 6. Whole-Job Labor, Hardware & Logistics */}
      <Card icon={HardHat} title="Labor, wrapping & delivery" summary={laborSummary}>
        <PillGroup
          label="Hardware & consumables pack (screws, glue, tape, sanding)"
          value={config.hardwarePack}
          options={HARDWARE_PACK_OPTIONS}
          onChange={(hardwarePack) => onConfigChange({ hardwarePack })}
        />

        <div className="space-y-2 border-t border-line/70 pt-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold text-muted">Workshop labor hours</p>
            <button
              type="button"
              onClick={() =>
                onConfigChange(
                  config.laborAuto
                    ? {
                        laborAuto: false,
                        workshopHours: suggestedLabor.workshopHours,
                        paintHours: suggestedLabor.paintHours,
                        cncHours: suggestedLabor.cncHours,
                        laserHours: suggestedLabor.laserHours,
                        artworkHours: suggestedLabor.artworkHours,
                      }
                    : { laborAuto: true },
                )
              }
              className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold transition-colors ${
                config.laborAuto
                  ? "bg-accent-soft text-accent"
                  : "border border-line bg-bg text-muted hover:text-ink"
              }`}
            >
              {config.laborAuto ? "Auto-calculated (click to edit)" : "Manual hours · Reset to auto"}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Stepper
              label="Carpentry"
              value={activeLabor.workshopHours}
              min={0}
              max={500}
              step={0.5}
              suffix="h"
              onChange={(v) => editLaborHour("workshopHours", v)}
            />
            <Stepper
              label="Painting"
              value={activeLabor.paintHours}
              min={0}
              max={500}
              step={0.5}
              suffix="h"
              onChange={(v) => editLaborHour("paintHours", v)}
            />
            <Stepper
              label="CNC router"
              value={activeLabor.cncHours}
              min={0}
              max={200}
              step={0.5}
              suffix="h"
              onChange={(v) => editLaborHour("cncHours", v)}
            />
            <Stepper
              label="Laser cutting"
              value={activeLabor.laserHours}
              min={0}
              max={200}
              step={0.5}
              suffix="h"
              onChange={(v) => editLaborHour("laserHours", v)}
            />
            <Stepper
              label="Artwork prep"
              value={activeLabor.artworkHours}
              min={0}
              max={100}
              step={0.5}
              suffix="h"
              onChange={(v) => editLaborHour("artworkHours", v)}
            />
          </div>
        </div>

        <div className="space-y-2 border-t border-line/70 pt-3">
          <p className="text-[11px] font-semibold text-muted">Wrapping, delivery &amp; site work</p>
          <div className="grid grid-cols-2 gap-2">
            <Stepper label="Nylon stretch" value={config.wrappingRolls} min={0} max={50} suffix="roll" onChange={(wrappingRolls) => onConfigChange({ wrappingRolls })} />
            <Stepper label="Bubble wrap" value={config.bubbleWrapRolls} min={0} max={50} suffix="roll" onChange={(bubbleWrapRolls) => onConfigChange({ bubbleWrapRolls })} />
            <Stepper label="Site visit" value={config.siteVisitCount} min={0} max={20} onChange={(siteVisitCount) => onConfigChange({ siteVisitCount })} />
            <Stepper label="Truck trips" value={config.transportTrips} min={0} max={30} onChange={(transportTrips) => onConfigChange({ transportTrips })} />
            <Stepper label="Installation" value={config.installHours} min={0} max={200} step={1} suffix="h" onChange={(installHours) => onConfigChange({ installHours })} />
            <Stepper label="Dismantling" value={config.dismantleHours} min={0} max={200} step={1} suffix="h" onChange={(dismantleHours) => onConfigChange({ dismantleHours })} />
            <Stepper label="Electrician" value={config.electricianHours} min={0} max={100} step={1} suffix="h" onChange={(electricianHours) => onConfigChange({ electricianHours })} />
            <Stepper label="Packing sets" value={config.packagingSets} min={0} max={50} onChange={(packagingSets) => onConfigChange({ packagingSets })} />
          </div>
        </div>
      </Card>
    </div>
  );
}
