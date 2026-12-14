"use client";

import { Check, ChevronDown, RotateCcw } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { CustomSelect, type SelectOption } from "@/components/workspace/manual-pricing/custom-select";
import {
  defaultThicknessForMaterial,
  partMaterialForBoard,
  resolveDefaultBoardId,
  thicknessesForMaterial,
} from "@/lib/manual-pricing/materials-helper";
import { formatPrice } from "@/lib/studio/permissions";
import { useCanReadPrices } from "@/lib/studio/use-access";
import type { PriceBook } from "@/lib/systems/materials";
import type { PartMaterial } from "@/lib/systems/modular/schema";

const MAIN_MATERIALS: { id: PartMaterial; label: string; hint: string; swatch: string }[] = [
  { id: "paint", label: "Painted MDF", hint: "Primer + PU", swatch: "bg-[#f3f4f6] border-[#d1d5db]" },
  { id: "mdf", label: "Raw MDF", hint: "Unpainted", swatch: "bg-[#c8a27a] border-[#a8825a]" },
  { id: "laminate", label: "Melamine", hint: "Lamica", swatch: "bg-[#e5dfd5] border-[#c4bba8]" },
  { id: "metal", label: "Metal", hint: "Powder steel", swatch: "bg-[#4b5563] border-[#374151]" },
  { id: "glass", label: "Acrylic / Plexi", hint: "Clear / opal", swatch: "bg-sky-200/75 border-sky-400/70" },
  { id: "wood", label: "Plywood", hint: "Structural", swatch: "bg-[#d6b286] border-[#b48f60]" },
];

export function formatMaterialLabel(
  material: PartMaterial,
  thicknessMm: number,
  materialId: string | undefined,
  book: PriceBook,
): string {
  if (materialId) {
    const defaultId = resolveDefaultBoardId(material, thicknessMm, book);
    if (!defaultId || materialId !== defaultId) {
      const found = book.materials.find((m) => m.id === materialId);
      if (found) return `${found.name}`;
    }
  }
  const foundMain = MAIN_MATERIALS.find((m) => m.id === material);
  return `${foundMain?.label ?? material} ${thicknessMm} mm`;
}

export function MaterialThicknessPicker({
  priceBook,
  material,
  materialId,
  thicknessMm,
  active = true,
  onSelect,
  extraActions,
}: {
  priceBook: PriceBook;
  material: PartMaterial;
  materialId?: string;
  thicknessMm: number;
  active?: boolean;
  onSelect: (next: { material: PartMaterial; materialId?: string; thicknessMm: number }) => void;
  extraActions?: ReactNode;
}) {
  const canReadPrices = useCanReadPrices();
  const [otherOpen, setOtherOpen] = useState(false);

  const customSheet = useMemo(() => {
    if (!active || !materialId) return null;
    const defaultId = resolveDefaultBoardId(material, thicknessMm, priceBook);
    if (defaultId && materialId === defaultId) return null;
    return priceBook.materials.find((mat) => mat.id === materialId) ?? null;
  }, [active, material, materialId, thicknessMm, priceBook]);

  const allBoardOptions = useMemo<SelectOption[]>(() => {
    const boards = priceBook.materials.filter((mat) => mat.unit === "board" || mat.unit === "m2");
    return boards.map((mat) => ({
      value: mat.id,
      label: mat.name,
      hint:
        mat.boardWidthMm && mat.boardHeightMm
          ? `${Math.round(mat.boardWidthMm / 10)} × ${Math.round(mat.boardHeightMm / 10)} cm`
          : undefined,
      badge: canReadPrices ? `${formatPrice(mat.priceCents, true)}/${mat.unit}` : undefined,
    }));
  }, [priceBook.materials, canReadPrices]);

  const activeThicknesses = useMemo(
    () => thicknessesForMaterial(material, priceBook),
    [material, priceBook],
  );

  function pickMaterialFamily(nextMaterial: PartMaterial) {
    setOtherOpen(false);
    const available = thicknessesForMaterial(nextMaterial, priceBook);
    const nextThickness = available.includes(thicknessMm)
      ? thicknessMm
      : defaultThicknessForMaterial(nextMaterial, priceBook);
    const resolvedId = resolveDefaultBoardId(nextMaterial, nextThickness, priceBook);
    onSelect({
      material: nextMaterial,
      materialId: resolvedId,
      thicknessMm: nextThickness,
    });
  }

  return (
    <div className="space-y-3">
      {/* Row 1: Tactile 3×2 grid of main shop materials */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {MAIN_MATERIALS.map((entry) => {
          const isSelected = active && !customSheet && material === entry.id;
          return (
            <button
              key={entry.id}
              type="button"
              onClick={() => pickMaterialFamily(entry.id)}
              className={`group flex items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-left transition-all ${
                isSelected
                  ? "border-accent bg-accent-soft text-accent shadow-soft ring-1 ring-accent/25"
                  : "border-line bg-panel text-ink shadow-soft hover:-translate-y-px hover:border-accent-line hover:bg-accent-soft/20"
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className={`h-5 w-5 shrink-0 rounded-full border shadow-inner ${entry.swatch}`}
                />
                <div className="min-w-0">
                  <span className="block truncate text-xs font-semibold leading-4">{entry.label}</span>
                  <span className="mt-0.5 block truncate text-[10px] text-muted">{entry.hint}</span>
                </div>
              </div>
              {isSelected ? (
                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent">
                  <Check size={10} strokeWidth={3} aria-hidden="true" />
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* Row 2: Thickness pills ONLY for the chosen material */}
      {active && !customSheet ? (
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-line/80 bg-raised/35 px-3 py-2">
          <span className="mr-1 text-[11px] font-semibold text-muted">Thickness</span>
          {activeThicknesses.map((mm) => {
            const isPillActive = thicknessMm === mm;
            return (
              <button
                key={mm}
                type="button"
                onClick={() => {
                  setOtherOpen(false);
                  const resolvedId = resolveDefaultBoardId(material, mm, priceBook);
                  onSelect({
                    material,
                    materialId: resolvedId,
                    thicknessMm: mm,
                  });
                }}
                className={`rounded-lg border px-2.5 py-1 font-mono text-[11.5px] font-semibold transition-all ${
                  isPillActive
                    ? "border-accent bg-accent text-on-accent shadow-soft"
                    : "border-line bg-panel text-muted hover:border-line-strong hover:text-ink"
                }`}
              >
                {mm} mm
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Row 3: Optional "Other sheet from Price Book" + extra action */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setOtherOpen((open) => !open)}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
            customSheet || otherOpen
              ? "border-accent bg-accent-soft text-accent shadow-soft"
              : "border-dashed border-line-strong bg-bg text-muted hover:border-accent-line hover:text-ink"
          }`}
        >
          <span>
            {customSheet ? `Price Book: ${customSheet.name}` : "Other sheet from Price Book"}
          </span>
          <ChevronDown
            size={12.5}
            strokeWidth={2.2}
            aria-hidden="true"
            className={`transition-transform duration-150 ${otherOpen ? "rotate-180" : ""}`}
          />
        </button>
        {extraActions}
      </div>

      {otherOpen ? (
        <div className="animate-pop space-y-1.5 rounded-xl border border-accent-line/60 bg-raised/35 p-2.5">
          <span className="block text-[11px] font-medium text-muted">
            Pick any sheet from your Price Book (PVC, Foam board, colored Melamine, mirror/colored Plexi, Hardboard…)
          </span>
          <CustomSelect
            ariaLabel="Other material from Price Book"
            searchPlaceholder="Search PVC, foam, melamine, acrylic, MDF…"
            value={materialId ?? ""}
            options={allBoardOptions}
            placeholder="Choose a Price Book sheet…"
            onChange={(nextId) => {
              const found = priceBook.materials.find((mat) => mat.id === nextId);
              if (!found) return;
              const matKind = partMaterialForBoard(found);
              onSelect({
                material: matKind,
                materialId: found.id,
                thicknessMm: found.thicknessMm ?? thicknessMm,
              });
              setOtherOpen(false);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Compact 1-line material bar for individual stand parts (Sides, Back, Header, Shelves, Base).
 * Defaults to "Same as stand" so designers don't re-pick material on every step unless it differs.
 */
export function PartMaterialBar({
  label,
  priceBook,
  material,
  materialId,
  thicknessMm,
  isCustomOverride,
  standMaterialLabel,
  onSelect,
  onResetToStand,
  active = true,
  extraActions,
}: {
  label: string;
  priceBook: PriceBook;
  material: PartMaterial;
  materialId?: string;
  thicknessMm: number;
  isCustomOverride: boolean;
  standMaterialLabel?: string;
  onSelect: (next: { material: PartMaterial; materialId?: string; thicknessMm: number }) => void;
  onResetToStand?: () => void;
  active?: boolean;
  extraActions?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const currentLabel = active
    ? formatMaterialLabel(material, thicknessMm, materialId, priceBook)
    : "No main carcass";

  return (
    <div className="rounded-xl border border-line bg-raised/35 transition-colors">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="min-w-0">
          <span className="block text-[10.5px] font-medium text-muted">{label}</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-xs font-semibold text-ink">{currentLabel}</span>
            {!isCustomOverride && standMaterialLabel ? (
              <span className="rounded-full bg-accent-soft px-1.5 py-px text-[10px] font-medium text-accent">
                Same as stand
              </span>
            ) : isCustomOverride ? (
              <span className="rounded-full bg-warn-soft px-1.5 py-px text-[10px] font-medium text-warn">
                Custom
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {isCustomOverride && onResetToStand ? (
            <button
              type="button"
              onClick={() => {
                onResetToStand();
                setOpen(false);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-panel px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:border-line-strong hover:text-ink"
              title="Match stand main material"
            >
              <RotateCcw size={11} strokeWidth={2.2} aria-hidden="true" />
              Match stand
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-colors ${
              open
                ? "border-accent bg-accent text-on-accent"
                : "border-line bg-panel text-ink hover:border-accent-line hover:text-accent"
            }`}
          >
            <span>{open ? "Done" : "Change"}</span>
            <ChevronDown
              size={12}
              strokeWidth={2.3}
              aria-hidden="true"
              className={`transition-transform duration-150 ${open ? "rotate-180" : ""}`}
            />
          </button>
        </div>
      </div>

      {open ? (
        <div className="animate-pop border-t border-line/80 bg-panel/70 p-3">
          <MaterialThicknessPicker
            priceBook={priceBook}
            material={material}
            materialId={materialId}
            thicknessMm={thicknessMm}
            active={active}
            onSelect={onSelect}
            extraActions={extraActions}
          />
        </div>
      ) : null}
    </div>
  );
}
