"use client";

import { Check, ChevronDown } from "lucide-react";
import { useMemo, useState } from "react";
import { CustomSelect, type SelectOption } from "@/components/workspace/manual-pricing/custom-select";
import {
  partMaterialForBoard,
  resolveDefaultBoardId,
  thicknessesForMaterial,
} from "@/lib/manual-pricing/materials-helper";
import { formatPrice } from "@/lib/studio/permissions";
import { useCanReadPrices } from "@/lib/studio/use-access";
import type { PriceBook } from "@/lib/systems/materials";
import type { PartMaterial } from "@/lib/systems/modular/schema";

const MAIN_MATERIALS: { id: PartMaterial; label: string; hint: string }[] = [
  { id: "paint", label: "Painted MDF", hint: "Primer + PU paint" },
  { id: "mdf", label: "Raw MDF", hint: "Unpainted" },
  { id: "laminate", label: "Melamine", hint: "Lamica" },
  { id: "metal", label: "Metal", hint: "Powder-coated steel" },
  { id: "glass", label: "Acrylic / Plexi", hint: "Clear / opal" },
  { id: "wood", label: "Plywood", hint: "Structural wood" },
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
  extraActions?: React.ReactNode;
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

  const rows = useMemo(
    () =>
      MAIN_MATERIALS.map((entry) => ({
        ...entry,
        thicknesses: thicknessesForMaterial(entry.id, priceBook),
      })),
    [priceBook],
  );

  return (
    <div className="space-y-2">
      <div className="divide-y divide-line/80 overflow-hidden rounded-xl border border-line bg-bg">
        {rows.map((row) => {
          const isRowActive = active && !customSheet && material === row.id;
          return (
            <div
              key={row.id}
              className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 transition-colors ${
                isRowActive ? "bg-accent-soft/45" : "hover:bg-raised/45"
              }`}
            >
              <div className="min-w-[112px]">
                <div className="flex items-center gap-1.5">
                  <span className={`text-xs font-semibold ${isRowActive ? "text-accent" : "text-ink"}`}>
                    {row.label}
                  </span>
                  {isRowActive ? (
                    <Check size={12} strokeWidth={2.7} className="text-accent" aria-hidden="true" />
                  ) : null}
                </div>
                <span className="block text-[10px] text-muted">{row.hint}</span>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-1">
                {row.thicknesses.map((mm) => {
                  const isPillActive = isRowActive && thicknessMm === mm;
                  return (
                    <button
                      key={mm}
                      type="button"
                      onClick={() => {
                        setOtherOpen(false);
                        const resolvedId = resolveDefaultBoardId(row.id, mm, priceBook);
                        onSelect({
                          material: row.id,
                          materialId: resolvedId,
                          thicknessMm: mm,
                        });
                      }}
                      className={`rounded-lg border px-2 py-1 font-mono text-[11px] font-semibold transition-all ${
                        isPillActive
                          ? "border-accent bg-accent text-on-accent shadow-soft"
                          : isRowActive
                            ? "border-accent-line/60 bg-panel text-ink hover:border-accent hover:text-accent"
                            : "border-line bg-panel text-muted hover:border-line-strong hover:text-ink"
                      }`}
                    >
                      {mm} mm
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Secondary row: Other material from Price Book dropdown + optional extra actions */}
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
            {customSheet ? `Price Book: ${customSheet.name}` : "Other material from Price Book"}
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
