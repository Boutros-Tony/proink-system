"use client";

import { ChevronDown, Layers, Plus, Trash2, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { CustomSelect, type SelectOption } from "@/components/workspace/manual-pricing/custom-select";
import { formatPrice } from "@/lib/studio/permissions";
import { useCanReadPrices } from "@/lib/studio/use-access";
import type { PricedBoard } from "@/lib/ai/price-boards";
import type { GeneratedPiecePreview } from "@/lib/manual-pricing/compile";
import { newManualId, type ManualCustomPiece, type ManualItemConfig } from "@/lib/manual-pricing/schema";
import { PIECE_MATERIALS, type PriceBook } from "@/lib/systems/materials";
import type { PartMaterial } from "@/lib/systems/modular/schema";

export function CustomPiecesEditor({
  item,
  generatedPieces,
  boards,
  sparse,
  priceBook,
  onChange,
}: {
  item: ManualItemConfig;
  generatedPieces: GeneratedPiecePreview[];
  boards: PricedBoard[];
  sparse: { board: string; usedPercent: number; pieces: string[] }[];
  priceBook: PriceBook;
  onChange: (patch: Partial<ManualItemConfig>) => void;
}) {
  const canReadPrices = useCanReadPrices();
  const [expanded, setExpanded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [widthCm, setWidthCm] = useState("60");
  const [heightCm, setHeightCm] = useState("40");
  const [thicknessMm, setThicknessMm] = useState("17");
  const [material, setMaterial] = useState<PartMaterial>("paint");
  const [materialId, setMaterialId] = useState("");
  const [quantity, setQuantity] = useState("1");

  const boardMaterials = useMemo(
    () => priceBook.materials.filter((mat) => mat.unit === "board" || mat.unit === "m2"),
    [priceBook.materials],
  );

  const pieceMaterialOptions = useMemo<SelectOption[]>(
    () => PIECE_MATERIALS.map((m) => ({ value: m.id, label: m.label })),
    [],
  );

  const boardMaterialOptions = useMemo<SelectOption[]>(
    () => [
      { value: "", label: "Auto-match shop board", hint: "Uses default sheet for chosen material & thickness" },
      ...boardMaterials.map((mat) => ({
        value: mat.id,
        label: mat.name,
        hint:
          mat.boardWidthMm && mat.boardHeightMm
            ? `${Math.round(mat.boardWidthMm / 10)} × ${Math.round(mat.boardHeightMm / 10)} cm`
            : undefined,
        badge: canReadPrices ? `${formatPrice(mat.priceCents, true)}/${mat.unit}` : undefined,
      })),
    ],
    [boardMaterials, canReadPrices],
  );

  const totalBoardSheets = boards.reduce((sum, board) => sum + board.boards, 0);

  function addCustomPiece() {
    const w = Number(widthCm);
    const h = Number(heightCm);
    const t = Number(thicknessMm);
    const qty = Math.max(1, Math.round(Number(quantity) || 1));
    if (!Number.isFinite(w) || w < 1 || !Number.isFinite(h) || h < 1 || !Number.isFinite(t) || t < 0.5) return;
    const piece: ManualCustomPiece = {
      id: newManualId("pc"),
      name: name.trim() || `Custom piece ${item.customPieces.length + 1}`,
      widthCm: Math.round(w * 100) / 100,
      heightCm: Math.round(h * 100) / 100,
      thicknessMm: t,
      material,
      ...(materialId ? { materialId } : {}),
      quantity: qty,
    };
    onChange({ customPieces: [...item.customPieces, piece] });
    setName("");
    setAdding(false);
    setExpanded(true);
  }

  function removeCustomPiece(id: string) {
    onChange({ customPieces: item.customPieces.filter((piece) => piece.id !== id) });
  }

  return (
    <section className="overflow-hidden rounded-xl border border-line bg-panel shadow-soft">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-raised/45"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-accent-line/60 bg-accent-soft/80 text-accent">
            <Layers size={13} strokeWidth={2.1} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[12.5px] font-semibold tracking-tight text-ink">Board nesting &amp; cut pieces</p>
            <p className="truncate text-[11px] text-muted">
              {totalBoardSheets > 0
                ? `${totalBoardSheets} ${totalBoardSheets === 1 ? "sheet" : "sheets"} · ${generatedPieces.length} piece types`
                : generatedPieces.length > 0
                  ? `${generatedPieces.length} piece types`
                  : "No cut board pieces yet"}
            </p>
          </div>
        </div>
        <ChevronDown
          size={14}
          strokeWidth={2.2}
          aria-hidden="true"
          className={`shrink-0 text-subtle transition-transform duration-150 ${expanded ? "rotate-180 text-accent" : ""}`}
        />
      </button>

      {/* Live board summary chips (always visible when boards exist) */}
      {boards.length > 0 ? (
        <div className="border-t border-line/70 bg-raised/30 px-3.5 py-2.5 space-y-1.5">
          {boards.map((board) => (
            <div key={`${board.name}-${board.size ?? ""}`} className="flex items-center justify-between gap-2 text-[11.5px]">
              <div className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">{board.name}</span>
                {board.usedPercents && board.usedPercents.length > 0 ? (
                  <span className="text-[10.5px] text-muted">
                    Fill: {board.usedPercents.map((pct) => `${pct}%`).join(", ")}
                  </span>
                ) : null}
              </div>
              <div className="shrink-0 text-right font-mono tabular-nums">
                <span className="text-[11px] text-muted">
                  {board.boards} {board.unit}
                </span>
                <span className="ml-2 font-semibold text-ink">{formatPrice(board.totalCents, canReadPrices)}</span>
              </div>
            </div>
          ))}
          {sparse.length > 0 ? (
            <p className="mt-1 flex items-start gap-1.5 rounded-lg bg-warn-soft/75 px-2.5 py-1.5 text-[11px] leading-4 text-warn">
              <TriangleAlert size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                Low fill on {sparse[0].board} ({sparse[0].usedPercent}% used) — consider matching thickness/material to share another board.
              </span>
            </p>
          ) : null}
        </div>
      ) : null}

      {expanded ? (
        <div className="border-t border-line px-3.5 py-3 space-y-3">
          {generatedPieces.length > 0 ? (
            <ul className="divide-y divide-line/70 rounded-lg border border-line bg-bg/60">
              {generatedPieces.map((piece, index) => (
                <li key={`${piece.name}-${index}`} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11.5px]">
                  <div className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-ink">
                      {piece.name}
                      {piece.custom ? (
                        <span className="ml-1.5 rounded-full bg-accent-soft px-1.5 py-px text-[9.5px] font-semibold text-accent">
                          Custom
                        </span>
                      ) : null}
                    </span>
                    <span className="font-mono text-[10.5px] text-muted">
                      {piece.widthCm} × {piece.heightCm} cm · {piece.thicknessMm} mm · {piece.materialId ?? piece.material}
                    </span>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] font-semibold text-ink">
                    ×{piece.quantity * item.quantity}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-muted">
              No board pieces generated for this item yet. Add a custom piece below.
            </p>
          )}

          {item.customPieces.length > 0 ? (
            <div className="space-y-1">
              <p className="eyebrow">Custom pieces on this item</p>
              <ul className="space-y-1">
                {item.customPieces.map((piece) => (
                  <li key={piece.id} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-raised/40 px-2.5 py-1.5 text-xs">
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-medium text-ink">{piece.name}</span>
                      <span className="ml-1.5 font-mono text-[11px] text-muted">
                        {piece.widthCm}×{piece.heightCm} cm · {piece.thicknessMm}mm · ×{piece.quantity}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => removeCustomPiece(piece.id)}
                      aria-label={`Remove ${piece.name}`}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-subtle transition-colors hover:bg-danger-soft hover:text-danger"
                    >
                      <Trash2 size={12.5} strokeWidth={2} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {adding ? (
            <div className="space-y-2.5 rounded-xl border border-accent-line/70 bg-raised/40 p-3">
              <p className="text-xs font-semibold text-ink">Add custom cut piece (cm)</p>
              <input
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Piece name (e.g. Side divider, Acrylic back)"
                className="field py-1.5 text-xs"
              />
              <div className="grid grid-cols-4 gap-2">
                <label className="text-[10.5px] font-medium text-muted">
                  W (cm)
                  <input type="number" min={1} value={widthCm} onChange={(e) => setWidthCm(e.target.value)} className="field mt-1 py-1 font-mono text-xs" />
                </label>
                <label className="text-[10.5px] font-medium text-muted">
                  H (cm)
                  <input type="number" min={1} value={heightCm} onChange={(e) => setHeightCm(e.target.value)} className="field mt-1 py-1 font-mono text-xs" />
                </label>
                <label className="text-[10.5px] font-medium text-muted">
                  Thk (mm)
                  <input type="number" min={0.5} step={0.5} value={thicknessMm} onChange={(e) => setThicknessMm(e.target.value)} className="field mt-1 py-1 font-mono text-xs" />
                </label>
                <label className="text-[10.5px] font-medium text-muted">
                  Qty
                  <input type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} className="field mt-1 py-1 font-mono text-xs" />
                </label>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <span className="block text-[10.5px] font-medium text-muted">Finish / group</span>
                  <CustomSelect
                    compact
                    ariaLabel="Finish or material group"
                    value={material}
                    options={pieceMaterialOptions}
                    onChange={(next) => setMaterial(next as PartMaterial)}
                  />
                </div>
                <div className="space-y-1">
                  <span className="block text-[10.5px] font-medium text-muted">Specific sheet (optional)</span>
                  <CustomSelect
                    compact
                    ariaLabel="Specific sheet"
                    searchPlaceholder="Search boards & plexi…"
                    value={materialId}
                    options={boardMaterialOptions}
                    onChange={(nextId) => {
                      setMaterialId(nextId);
                      const found = boardMaterials.find((mat) => mat.id === nextId);
                      if (found?.thicknessMm) setThicknessMm(String(found.thicknessMm));
                    }}
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button type="button" onClick={() => setAdding(false)} className="btn btn-ghost px-2.5 py-1.5 text-xs">
                  Cancel
                </button>
                <button type="button" onClick={addCustomPiece} className="btn btn-primary px-3 py-1.5 text-xs">
                  Add piece
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-line-strong bg-panel py-2 text-xs font-medium text-muted transition-colors hover:border-accent-line hover:bg-accent-soft/40 hover:text-accent"
            >
              <Plus size={13} strokeWidth={2.25} aria-hidden="true" />
              Add custom board / plexi piece
            </button>
          )}
        </div>
      ) : null}
    </section>
  );
}
