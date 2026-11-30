"use client";

import { SelectField } from "@/components/workspace/fields";
import { formatCents } from "@/lib/format";
import { CUTTERS, cutterGap, defaultCutter, defaultEdgeMargin, defaultGrain, type Cutter } from "@/lib/production/cutting";
import { getPriceBook, getServerPriceBook, setPriceBook, subscribePriceBook } from "@/lib/studio/price-book";
import { boardAreaM2, DEFAULT_BOARD, PIECE_MATERIALS, pricePerM2Cents, THIN_PIECE_MM, type PricedMaterial } from "@/lib/systems/materials";
import type { PartMaterial } from "@/lib/systems/modular/schema";
import { ChevronDown, ChevronRight, Copy, Info, Plus, Trash } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  BulkBar,
  CategoryRail,
  Drawer,
  EmptyState,
  Highlight,
  Num,
  Segmented,
  TextInput,
  bulkButton,
  bulkDangerButton,
  type TabProps,
} from "./controls";
import { FAMILY_LABEL, groupByFamily, materialFamily, materialMatches, newId, type FamilyId } from "./search";

/** A book with more than this is rejected and replaced by the starting list. */
const MAX_MATERIALS = 100;

const SORTS = [
  { id: "name", label: "Name" },
  { id: "price-asc", label: "Price low to high" },
  { id: "price-desc", label: "Price high to low" },
  { id: "thickness", label: "Thickness" },
] as const;

type SortId = (typeof SORTS)[number]["id"];
type UseFilter = "any" | "unused" | PartMaterial;
type Selection = { key: string; ids: Set<string> };

const CUTTER_LABEL: Record<Cutter, string> = { saw: "Saw", laser: "Laser", cnc: "CNC" };

const dangerButton = "btn border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger hover:bg-danger/10";

function dollarsToCents(dollars: number) {
  return Math.min(100_000_000, Math.max(0, Math.round(dollars * 100)));
}

function scaleCents(cents: number, percent: number) {
  return Math.min(100_000_000, Math.max(0, Math.round(cents * (1 + percent / 100))));
}

function copyName(name: string) {
  const suffix = " (copy)";
  const base = name.length + suffix.length <= 80 ? name : name.slice(0, 80 - suffix.length).trimEnd();
  return `${base}${suffix}`;
}

function pieceLabel(piece: PartMaterial | null) {
  return PIECE_MATERIALS.find((option) => option.id === piece)?.label ?? null;
}

function pieceFromSelect(value: string): PartMaterial | null {
  return PIECE_MATERIALS.some((option) => option.id === value) ? (value as PartMaterial) : null;
}

function sizeLine(material: PricedMaterial) {
  if (material.unit !== "board") return "Bought by m²";
  const width = material.boardWidthMm ?? DEFAULT_BOARD.width;
  const height = material.boardHeightMm ?? DEFAULT_BOARD.height;
  if (!material.thicknessMm) return `${width} × ${height} mm`;
  const thickness = Number.isInteger(material.thicknessMm) ? String(material.thicknessMm) : String(Math.round(material.thicknessMm * 10) / 10);
  return `${width} × ${height} mm · ${thickness} mm thick`;
}

function matchesUse(material: PricedMaterial, useFilter: UseFilter) {
  if (useFilter === "any") return true;
  if (useFilter === "unused") return material.piece === null;
  return material.piece === useFilter;
}

function compareMaterials(sort: SortId) {
  return (a: PricedMaterial, b: PricedMaterial) => {
    if (sort === "price-asc" || sort === "price-desc") {
      const diff = a.priceCents - b.priceCents;
      if (diff !== 0) return sort === "price-asc" ? diff : -diff;
    } else if (sort === "thickness") {
      const diff = (a.thicknessMm ?? Number.POSITIVE_INFINITY) - (b.thicknessMm ?? Number.POSITIVE_INFINITY);
      if (diff !== 0) return diff;
    }
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  };
}

function fromControl(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest("input, button, select, textarea, a, label"));
}

function saveMaterials(materials: PricedMaterial[]) {
  setPriceBook({ ...getPriceBook(), materials });
}

export function BoardsTab({ query, notify }: TabProps) {
  const book = useSyncExternalStore(subscribePriceBook, getPriceBook, getServerPriceBook);
  const [family, setFamily] = useState<FamilyId | null>(null);
  const [useFilter, setUseFilter] = useState<UseFilter>("any");
  const [sort, setSort] = useState<SortId>("name");
  const [noPrice, setNoPrice] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<FamilyId>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [addedId, setAddedId] = useState<string | null>(null);
  const [help, setHelp] = useState(false);

  const searched = book.materials.filter((material) => materialMatches(material, query));
  const rail = groupByFamily(searched);
  const narrowed = searched.filter((material) => (family === null || materialFamily(material) === family) && matchesUse(material, useFilter));
  const noPriceCount = narrowed.filter((material) => material.priceCents === 0).length;
  if (noPrice && noPriceCount === 0) setNoPrice(false);
  const listed = (noPrice && noPriceCount > 0 ? narrowed.filter((material) => material.priceCents === 0) : narrowed).slice().sort(compareMaterials(sort));
  const groups = groupByFamily(listed);
  const visibleKey = groups.flatMap((group) => group.materials.map((material) => material.id)).sort().join("\0");
  const [selection, setSelection] = useState<Selection>(() => ({ key: visibleKey, ids: new Set() }));
  if (selection.key !== visibleKey) {
    const ids = new Set<string>();
    for (const id of selection.ids) if (visibleKey.split("\0").includes(id)) ids.add(id);
    setSelection({ key: visibleKey, ids });
  }
  const selected = selection.key === visibleKey ? selection.ids : new Set([...selection.ids].filter((id) => visibleKey.split("\0").includes(id)));

  const editing = openId ? book.materials.find((material) => material.id === openId) : undefined;
  if (openId && !editing) setOpenId(null);

  useEffect(() => {
    if (openId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setSelection((current) => (current.ids.size === 0 ? current : { key: current.key, ids: new Set() }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId]);

  function changeSelection(update: (current: Set<string>) => Set<string>) {
    setSelection((current) => {
      const base = new Set<string>();
      for (const id of current.ids) if (visibleKey.split("\0").includes(id)) base.add(id);
      return { key: visibleKey, ids: update(base) };
    });
  }

  function update(id: string, changes: Partial<PricedMaterial>) {
    saveMaterials(getPriceBook().materials.map((material) => (material.id === id ? { ...material, ...changes } : material)));
  }

  function openMaterial(id: string) {
    setOpenId(id);
    setAddedId((current) => (current === id ? current : null));
  }

  function closeDrawer() {
    setOpenId(null);
    setAddedId(null);
  }

  function add() {
    const current = getPriceBook();
    if (current.materials.length >= MAX_MATERIALS) {
      notify("The price book holds 100 materials. Delete one before adding another.");
      return;
    }
    const material: PricedMaterial = {
      id: newId("custom"),
      name: family && family !== "other" ? `New ${FAMILY_LABEL[family]}` : "New material",
      // A new metal row is a metal sheet immediately, so material "metal" pieces can use it.
      piece: family === "metal" ? "metal" : null,
      unit: "board",
      priceCents: 0,
      boardWidthMm: DEFAULT_BOARD.width,
      boardHeightMm: DEFAULT_BOARD.height,
      wastePercent: 10,
    };
    saveMaterials([...current.materials, material]);
    setAddedId(material.id);
    setOpenId(material.id);
  }

  function duplicate(id: string) {
    const current = getPriceBook().materials;
    if (current.length >= MAX_MATERIALS) {
      notify("The price book holds 100 materials. Delete one before adding another.");
      return;
    }
    const index = current.findIndex((material) => material.id === id);
    const original = current[index];
    if (!original) return;
    const copy: PricedMaterial = { ...original, id: newId("custom"), name: copyName(original.name) };
    const next = current.slice();
    next.splice(index + 1, 0, copy);
    saveMaterials(next);
    setAddedId(null);
    setOpenId(copy.id);
    notify(`Duplicated “${original.name}”`);
  }

  function remove(ids: string[]) {
    const idSet = new Set(ids);
    const current = getPriceBook().materials;
    const removed = current.flatMap((material, index) => (idSet.has(material.id) ? [{ material, index }] : []));
    if (removed.length === 0) return;
    saveMaterials(current.filter((material) => !idSet.has(material.id)));
    if (openId && idSet.has(openId)) closeDrawer();
    const only = removed[0];
    notify(removed.length === 1 && only ? `Deleted “${only.material.name}”` : `Deleted ${removed.length} materials`, () => {
      const restored = getPriceBook().materials.slice();
      for (const { material, index } of removed.slice().sort((a, b) => b.index - a.index)) {
        if (restored.length >= MAX_MATERIALS) break;
        restored.splice(Math.min(index, restored.length), 0, material);
      }
      saveMaterials(restored);
    });
  }

  function adjustPrices(percent: number) {
    const ids = selected;
    const current = getPriceBook().materials;
    const previous = current.filter((material) => ids.has(material.id)).map((material) => ({ id: material.id, priceCents: material.priceCents }));
    if (previous.length === 0) return;
    saveMaterials(current.map((material) => (ids.has(material.id) ? { ...material, priceCents: scaleCents(material.priceCents, percent) } : material)));
    const shown = String(Math.round(Math.abs(percent) * 100) / 100);
    notify(percent > 0 ? `Raised prices by ${shown}%` : `Lowered prices by ${shown}%`, () => {
      const byId = new Map(previous.map((item) => [item.id, item.priceCents]));
      saveMaterials(getPriceBook().materials.map((material) => {
        const priceCents = byId.get(material.id);
        return priceCents === undefined ? material : { ...material, priceCents };
      }));
    });
  }

  function setUse(piece: PartMaterial | null) {
    const ids = selected;
    const current = getPriceBook().materials;
    const previous = current.filter((material) => ids.has(material.id)).map((material) => ({ id: material.id, piece: material.piece }));
    if (previous.length === 0) return;
    saveMaterials(current.map((material) => (ids.has(material.id) ? { ...material, piece } : material)));
    notify(`Set use to ${pieceLabel(piece) ?? "not used yet"}`, () => {
      const byId = new Map(previous.map((item) => [item.id, item.piece]));
      saveMaterials(getPriceBook().materials.map((material) => (byId.has(material.id) ? { ...material, piece: byId.get(material.id) ?? null } : material)));
    });
  }

  function clearFilters() {
    setFamily(null);
    setUseFilter("any");
    setNoPrice(false);
  }

  return (
    <div className={`flex items-start gap-8 ${selected.size > 0 ? "pb-16" : ""}`}>
      <CategoryRail
        label="Material families"
        entries={rail.map((group) => ({ id: group.id, label: group.label, count: group.materials.length }))}
        total={searched.length}
        active={family}
        onSelect={(id) => setFamily(id && id in FAMILY_LABEL ? (id as FamilyId) : null)}
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-muted">
            Used for
            <span className="w-36">
              <SelectField compact aria-label="Used for" value={useFilter} onChange={(event) => setUseFilter(event.target.value as UseFilter)}>
                <option value="any">Any use</option>
                {PIECE_MATERIALS.map((piece) => (
                  <option key={piece.id} value={piece.id}>{piece.label}</option>
                ))}
                <option value="unused">Not used yet</option>
              </SelectField>
            </span>
          </label>
          <label className="flex items-center gap-2 text-xs text-muted">
            Sort
            <span className="w-44">
              <SelectField compact aria-label="Sort" value={sort} onChange={(event) => setSort(event.target.value as SortId)}>
                {SORTS.map((option) => (
                  <option key={option.id} value={option.id}>{option.label}</option>
                ))}
              </SelectField>
            </span>
          </label>
          {noPriceCount > 0 ? (
            <button
              type="button"
              aria-pressed={noPrice}
              onClick={() => setNoPrice((on) => !on)}
              className={`inline-flex h-[30px] items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold ${noPrice ? "border-warn/30 bg-warn-soft text-warn" : "border-line bg-panel text-muted hover:text-ink"}`}
            >
              No price
              <span className="font-mono text-[11px]">{noPriceCount}</span>
            </button>
          ) : null}
          <div className="ml-auto flex items-center gap-1">
            <button type="button" aria-expanded={help} onClick={() => setHelp((on) => !on)} className="btn btn-ghost px-2.5 py-1.5 text-xs">
              <Info size={14} strokeWidth={2} aria-hidden="true" />
              How boards are priced
            </button>
            <button type="button" onClick={add} className="btn btn-primary px-3 py-2 text-xs">
              <Plus size={14} strokeWidth={2.25} aria-hidden="true" />
              Add material
            </button>
          </div>
        </div>

        {help ? (
          <p className="mt-3 max-w-3xl text-xs leading-5 text-muted">
            Add one row per sheet size. Two rows can be the same material — a 1 × 1 m paint board and a 2 × 2 m paint board. The cutting plan fills the largest sheet first, and uses a smaller sheet only for the leftover that fits on it. A piece up to {THIN_PIECE_MM} mm thick counts as one flat panel. A thicker piece is built as a hollow box, so every face counts. The offcut % is used when you buy by the square meter.
          </p>
        ) : null}

        <div className="mt-4">
          {book.materials.length === 0 ? (
            <EmptyState
              title="No materials yet"
              detail="Add a board or sheet and it will show up here."
              action={
                <button type="button" onClick={add} className="btn btn-primary px-3 py-2 text-xs">
                  <Plus size={14} strokeWidth={2.25} aria-hidden="true" />
                  Add material
                </button>
              }
            />
          ) : groups.length === 0 ? (
            <EmptyState
              title="No boards match"
              detail={query.trim() ? "Try another search." : "Clear the filters to see every board."}
              action={
                <button type="button" onClick={clearFilters} className="btn btn-secondary px-3 py-2 text-xs">
                  Clear filters
                </button>
              }
            />
          ) : (
            <div className="space-y-3">
              {groups.map((group) => (
                <FamilyCard
                  key={group.id}
                  label={group.label}
                  materials={group.materials}
                  query={query}
                  selected={selected}
                  openId={openId}
                  collapsible={family === null}
                  collapsed={collapsed.has(group.id)}
                  onToggleCollapsed={() => setCollapsed((current) => {
                    const next = new Set(current);
                    if (next.has(group.id)) next.delete(group.id);
                    else next.add(group.id);
                    return next;
                  })}
                  onToggleAll={(on) => changeSelection((current) => {
                    const next = new Set(current);
                    for (const material of group.materials) {
                      if (on) next.add(material.id);
                      else next.delete(material.id);
                    }
                    return next;
                  })}
                  onToggleOne={(id) => changeSelection((current) => {
                    const next = new Set(current);
                    if (next.has(id)) next.delete(id);
                    else next.add(id);
                    return next;
                  })}
                  onOpen={openMaterial}
                  onDuplicate={duplicate}
                  onDelete={(id) => remove([id])}
                  onPrice={(id, dollars) => update(id, { priceCents: dollarsToCents(dollars) })}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {editing ? (
        <BoardDrawer
          material={editing}
          autoFocusName={addedId === editing.id}
          onClose={closeDrawer}
          onChange={(changes) => update(editing.id, changes)}
          onDuplicate={() => duplicate(editing.id)}
          onDelete={() => remove([editing.id])}
        />
      ) : null}

      {selected.size > 0 ? (
        <BoardBulkBar count={selected.size} onClear={() => setSelection((current) => ({ key: current.key, ids: new Set() }))} onAdjust={adjustPrices} onSetUse={setUse} onDelete={() => remove([...selected])} />
      ) : null}
    </div>
  );
}

function FamilyCard({
  label,
  materials,
  query,
  selected,
  openId,
  collapsible,
  collapsed,
  onToggleCollapsed,
  onToggleAll,
  onToggleOne,
  onOpen,
  onDuplicate,
  onDelete,
  onPrice,
}: {
  label: string;
  materials: PricedMaterial[];
  query: string;
  selected: Set<string>;
  openId: string | null;
  collapsible: boolean;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onToggleAll: (on: boolean) => void;
  onToggleOne: (id: string) => void;
  onOpen: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onPrice: (id: string, dollars: number) => void;
}) {
  const ids = materials.map((material) => material.id);
  const selectedCount = ids.filter((id) => selected.has(id)).length;
  const all = ids.length > 0 && selectedCount === ids.length;
  const shown = !collapsible || !collapsed;
  const header = (
    <>
      <span className="text-[13px] font-semibold">{label}</span>
      <span className="font-mono text-[11px] text-subtle">{materials.length}</span>
      {collapsible ? collapsed ? <ChevronRight size={16} strokeWidth={2} aria-hidden="true" className="ml-auto text-subtle" /> : <ChevronDown size={16} strokeWidth={2} aria-hidden="true" className="ml-auto text-subtle" /> : null}
    </>
  );

  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-panel shadow-soft">
      {collapsible ? (
        <button type="button" aria-expanded={!collapsed} onClick={onToggleCollapsed} className={`flex w-full items-center gap-2 px-4 py-3 text-left ${shown ? "border-b border-line" : ""}`}>
          {header}
        </button>
      ) : (
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">{header}</div>
      )}
      {shown ? (
        <table className="w-full table-fixed text-left text-[13px]">
          <thead>
            <tr>
              <th className="w-11 py-2 pr-2 pl-4 font-normal">
                <Check checked={all} indeterminate={selectedCount > 0 && !all} label={`Select all ${label}`} onChange={onToggleAll} />
              </th>
              <th className="eyebrow py-2 pr-3 font-semibold">Name</th>
              <th className="eyebrow w-28 py-2 pr-3 font-semibold">Used for</th>
              <th className="eyebrow w-44 py-2 pr-3 font-semibold">Price</th>
              <th className="eyebrow w-24 py-2 pr-3 font-semibold">Per m²</th>
              <th className="w-24 py-2 pr-3"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {materials.map((material) => (
              <BoardRow
                key={material.id}
                material={material}
                query={query}
                selected={selected.has(material.id)}
                active={openId === material.id}
                onToggle={() => onToggleOne(material.id)}
                onOpen={() => onOpen(material.id)}
                onDuplicate={() => onDuplicate(material.id)}
                onDelete={() => onDelete(material.id)}
                onPrice={(dollars) => onPrice(material.id, dollars)}
              />
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

function BoardRow({
  material,
  query,
  selected,
  active,
  onToggle,
  onOpen,
  onDuplicate,
  onDelete,
  onPrice,
}: {
  material: PricedMaterial;
  query: string;
  selected: boolean;
  active: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onPrice: (dollars: number) => void;
}) {
  const used = pieceLabel(material.piece);
  return (
    <tr
      tabIndex={0}
      aria-label={`Edit ${material.name}`}
      onClick={(event) => {
        if (!fromControl(event.target)) onOpen();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target === event.currentTarget) {
          event.preventDefault();
          onOpen();
        }
      }}
      className={`group cursor-pointer border-t border-line outline-none focus-visible:bg-raised focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${selected ? "bg-accent-soft/50" : active ? "bg-raised/70" : "hover:bg-raised/60"}`}
    >
      <td className="py-2 pr-2 pl-4">
        <Check checked={selected} label={`Select ${material.name}`} onChange={() => onToggle()} />
      </td>
      <td className="overflow-hidden py-2 pr-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium"><Highlight text={material.name} query={query} /></span>
          {material.priceCents === 0 ? <span className="shrink-0 rounded-full bg-warn-soft px-1.5 py-px text-[10px] font-semibold text-warn">No price</span> : null}
        </div>
        <p className="mt-0.5 truncate text-[11px] text-muted">{sizeLine(material)}</p>
      </td>
      <td className="py-2 pr-3">
        {used ? <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">{used}</span> : <span className="text-subtle">—</span>}
      </td>
      <td className="py-2 pr-3">
        <div className="w-36">
          <Num compact hideLabel label={`${material.name} price`} prefix="$" suffix={material.unit === "board" ? "/ board" : "/ m²"} step={1} value={material.priceCents / 100} onCommit={onPrice} />
        </div>
      </td>
      <td className="py-2 pr-3 font-mono text-xs text-muted">{formatCents(pricePerM2Cents(material))}</td>
      <td className="py-2 pr-3">
        <div className="flex items-center justify-end gap-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
          <button type="button" title="Duplicate" aria-label={`Duplicate ${material.name}`} onClick={(event) => { event.stopPropagation(); onDuplicate(); }} className="flex h-7 w-7 items-center justify-center rounded-lg text-subtle hover:bg-bg hover:text-ink">
            <Copy size={14} strokeWidth={2} aria-hidden="true" />
          </button>
          <button type="button" title="Delete" aria-label={`Delete ${material.name}`} onClick={(event) => { event.stopPropagation(); onDelete(); }} className="flex h-7 w-7 items-center justify-center rounded-lg text-subtle hover:bg-danger-soft hover:text-danger">
            <Trash size={14} strokeWidth={2} aria-hidden="true" />
          </button>
          <ChevronRight size={15} strokeWidth={2} aria-hidden="true" className="text-subtle" />
        </div>
      </td>
    </tr>
  );
}

function BoardDrawer({
  material,
  autoFocusName,
  onClose,
  onChange,
  onDuplicate,
  onDelete,
}: {
  material: PricedMaterial;
  autoFocusName: boolean;
  onClose: () => void;
  onChange: (changes: Partial<PricedMaterial>) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const cutter = material.cutter ?? defaultCutter(material);
  const grain = material.grain ?? defaultGrain(material);
  const perSquare = formatCents(pricePerM2Cents(material));
  return (
    <Drawer
      title={material.name}
      subtitle={`${FAMILY_LABEL[materialFamily(material)]} · ${perSquare} per m²`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onDuplicate} className="btn btn-secondary px-3 py-2 text-xs">Duplicate</button>
          <button type="button" onClick={onDelete} className={`ml-auto ${dangerButton}`}>Delete</button>
          <button type="button" onClick={onClose} className="btn btn-primary px-3 py-2 text-xs">Done</button>
        </>
      }
    >
      <div key={material.id} className="space-y-7">
        <section>
          <h4 className="eyebrow">Basics</h4>
          <div className="mt-3 space-y-3">
            <NameField name={material.name} autoFocus={autoFocusName} onCommit={(name) => onChange({ name })} />
            <label className="block">
              <span className="eyebrow">Used for pieces made of</span>
              <div className="mt-1.5">
                <SelectField aria-label="Used for pieces made of" value={material.piece ?? ""} onChange={(event) => onChange({ piece: pieceFromSelect(event.target.value) })}>
                  <option value="">Not used yet</option>
                  {PIECE_MATERIALS.map((piece) => (
                    <option key={piece.id} value={piece.id}>{piece.label}</option>
                  ))}
                </SelectField>
              </div>
            </label>
            <Segmented
              label="Sold by"
              value={material.unit}
              options={[{ value: "board", label: "Board" }, { value: "m2", label: "m²" }]}
              onChange={(unit) => onChange(unit === "board" ? { unit, boardWidthMm: material.boardWidthMm ?? DEFAULT_BOARD.width, boardHeightMm: material.boardHeightMm ?? DEFAULT_BOARD.height } : { unit })}
            />
          </div>
        </section>

        <section>
          <h4 className="eyebrow">Size and price</h4>
          <div className="mt-3 grid grid-cols-2 gap-3">
            {material.unit === "board" ? (
              <>
                <Num label="Width" suffix="mm" decimals={0} allowZero={false} value={material.boardWidthMm ?? DEFAULT_BOARD.width} onCommit={(value) => {
                  const boardWidthMm = Math.min(20_000, Math.round(value));
                  if (boardWidthMm > 0) onChange({ boardWidthMm });
                }} />
                <Num label="Height" suffix="mm" decimals={0} allowZero={false} value={material.boardHeightMm ?? DEFAULT_BOARD.height} onCommit={(value) => {
                  const boardHeightMm = Math.min(20_000, Math.round(value));
                  if (boardHeightMm > 0) onChange({ boardHeightMm });
                }} />
              </>
            ) : (
              <p className="col-span-2 text-xs leading-5 text-muted">Bought by the square meter, so there is no board size.</p>
            )}
            <Num label="Thickness" suffix="mm" decimals={1} value={material.thicknessMm ?? 0} onCommit={(value) => {
              const thicknessMm = Math.min(500, Math.round(value * 10) / 10);
              onChange(thicknessMm > 0 ? { thicknessMm } : { thicknessMm: undefined });
            }} />
            <Num label={material.unit === "board" ? "Price per board" : "Price per m²"} prefix="$" step={1} value={material.priceCents / 100} onCommit={(dollars) => onChange({ priceCents: dollarsToCents(dollars) })} />
            <Num label="Offcuts" suffix="%" decimals={1} value={material.wastePercent} onCommit={(value) => onChange({ wastePercent: Math.min(100, Math.max(0, value)) })} />
          </div>
          <p className="mt-3 font-mono text-[11px] text-subtle">
            {perSquare} per m²
            {material.unit === "board" ? ` · ${boardAreaM2(material).toFixed(2)} m² per board` : ""}
          </p>
        </section>

        {material.unit === "board" ? (
          <section>
            <h4 className="eyebrow">Cutting</h4>
            <div className="mt-3">
              <Segmented label="Cut by" size="sm" value={cutter} options={CUTTERS.map((option) => ({ value: option, label: CUTTER_LABEL[option] }))} onChange={(next) => onChange({ cutter: next })} />
              <p className="mt-1.5 text-[11px] text-subtle">
                {cutter === "saw" ? "Pieces sit a blade apart." : `Pieces sit ${cutterGap(cutter, material.piece ?? "paint", material.thicknessMm ?? 3, 0)} mm apart.`}
              </p>
            </div>
            <div className="mt-4 w-36">
              <Num
                label="Edge margin"
                suffix="mm"
                decimals={0}
                value={material.edgeMarginMm ?? defaultEdgeMargin(cutter)}
                onCommit={(value) => onChange({ edgeMarginMm: Math.min(100, Math.max(0, Math.round(value))) })}
              />
            </div>
            <div className="mt-4">
              <Segmented
                label="Grain"
                size="sm"
                value={grain ? "one" : "none"}
                options={[{ value: "none", label: "None" }, { value: "one", label: "One way" }]}
                onChange={(value) => onChange({ grain: value === "one" })}
              />
              <p className="mt-1.5 text-[11px] text-subtle">
                {grain ? "Pieces keep the sheet's grain along their width and only turn half a turn." : "Pieces may turn any way to fit."}
              </p>
            </div>
          </section>
        ) : null}
      </div>
    </Drawer>
  );
}

function BoardBulkBar({
  count,
  onClear,
  onAdjust,
  onSetUse,
  onDelete,
}: {
  count: number;
  onClear: () => void;
  onAdjust: (percent: number) => void;
  onSetUse: (piece: PartMaterial | null) => void;
  onDelete: () => void;
}) {
  const [adjusting, setAdjusting] = useState(false);
  const [draft, setDraft] = useState("");
  const percent = Number(draft);
  const ready = draft.trim() !== "" && Number.isFinite(percent) && percent !== 0;

  return (
    <BulkBar count={count} onClear={onClear}>
      <div className="relative">
        <button type="button" aria-expanded={adjusting} onClick={() => setAdjusting((on) => !on)} className={bulkButton}>Adjust price</button>
        {adjusting ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!ready) return;
              onAdjust(percent);
              setDraft("");
              setAdjusting(false);
            }}
            className="absolute bottom-full left-0 z-10 mb-2 flex items-center gap-1.5 rounded-xl border border-line bg-panel p-2 shadow-float"
          >
            <input
              autoFocus
              value={draft}
              aria-label="Price change in percent"
              inputMode="decimal"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  setAdjusting(false);
                }
              }}
              placeholder="8"
              className="field w-16 py-1.5 font-mono text-xs"
            />
            <span className="text-xs text-subtle">%</span>
            <button type="submit" disabled={!ready} className="btn btn-primary px-2.5 py-1.5 text-xs">Apply</button>
          </form>
        ) : null}
      </div>
      <div className="w-36">
        <SelectField
          compact
          aria-label="Set use"
          value=""
          onChange={(event) => {
            const value = event.target.value;
            if (!value) return;
            onSetUse(value === "unused" ? null : pieceFromSelect(value));
          }}
        >
          <option value="">Set use</option>
          <option value="unused">Not used yet</option>
          {PIECE_MATERIALS.map((piece) => (
            <option key={piece.id} value={piece.id}>{piece.label}</option>
          ))}
        </SelectField>
      </div>
      <button type="button" onClick={onDelete} className={bulkDangerButton}>Delete</button>
    </BulkBar>
  );
}

function NameField({ name, autoFocus, onCommit }: { name: string; autoFocus: boolean; onCommit: (name: string) => void }) {
  const [focus, setFocus] = useState(autoFocus);
  return (
    <TextInput
      label="Name"
      value={name}
      maxLength={80}
      autoFocus={focus}
      onCommit={(next) => {
        setFocus(false);
        onCommit(next);
      }}
    />
  );
}

function Check({ checked, indeterminate = false, label, onChange }: { checked: boolean; indeterminate?: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <input
      type="checkbox"
      checked={checked}
      ref={(node) => {
        if (node) node.indeterminate = indeterminate && !checked;
      }}
      aria-label={label}
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => onChange(event.target.checked)}
      className="size-3.5 accent-[var(--color-accent)]"
    />
  );
}
