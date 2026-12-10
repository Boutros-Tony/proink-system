"use client";

import {
  Armchair,
  BookmarkPlus,
  Box,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  Eye,
  EyeOff,
  Grid2x2,
  HardHat,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Lightbulb,
  Monitor,
  Package,
  Paintbrush,
  Plus,
  Search,
  Send,
  Trash2,
  Truck,
  Undo2,
  Wrench,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BrandMark } from "@/components/workspace/brand";
import { QuoteSections } from "@/components/workspace/quote-sections";
import { dataRefs, type DataRef } from "@/lib/ai/cost-review";
import { formatQuantity } from "@/lib/format";
import { organizeWorkshopCosts } from "@/lib/studio/cost-tiers";
import { getCosting, setCosting } from "@/lib/studio/costing";
import { formatPrice, PRICE_DASH } from "@/lib/studio/permissions";
import { setPriceBook } from "@/lib/studio/price-book";
import { useCanReadPrices } from "@/lib/studio/use-access";
import { seedCatalog } from "@/lib/systems/catalog";
import {
  extraKey,
  newExtraId,
  removeExtra,
  setOverride,
  type CostLine,
  type CostedJob,
  type Costing,
  type ExtraLine,
  type LineOverride,
} from "@/lib/systems/costing";
import { applyPriceBook, type PriceBook } from "@/lib/systems/materials";
import type { DesignDocument } from "@/lib/systems/modular/schema";
import { clientSections, quoteTotals } from "@/lib/systems/sections";
import { QUOTE_GROUP_LABEL, type QuoteGroup } from "@/lib/systems/types";

const GROUP_ICON: Record<QuoteGroup, LucideIcon> = {
  structure: Box,
  panels: LayoutGrid,
  materials: Layers,
  hardware: Wrench,
  finishing: Paintbrush,
  graphics: ImageIcon,
  furniture: Armchair,
  equipment: Monitor,
  lighting: Lightbulb,
  electrical: Zap,
  flooring: Grid2x2,
  labor: HardHat,
  logistics: Truck,
  other: Package,
};

function unitLabel(unit: string) {
  return unit === "m2" ? "m²" : unit;
}

function patch(change: (costing: Costing) => Costing) {
  setCosting(change(getCosting()));
}

/** A number box that saves on Enter or blur. Esc puts the old value back, and ↑ ↓ step it. */
function Cell({
  label,
  value,
  onCommit,
  prefix,
  suffix,
  decimals = 2,
  step = 1,
}: {
  label: string;
  value: number;
  onCommit: (value: number) => void;
  prefix?: string;
  suffix?: string;
  decimals?: number;
  step?: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const factor = 10 ** decimals;
  const rounded = (input: number) => Math.round(input * factor) / factor;
  const shown = draft ?? String(rounded(value));

  function commit(raw: string) {
    setDraft(null);
    const next = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(next) || next < 0) return;
    if (rounded(next) !== rounded(value)) onCommit(rounded(next));
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      commit(event.currentTarget.value);
      event.currentTarget.blur();
    } else if (event.key === "Escape") {
      setDraft(null);
      event.currentTarget.blur();
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const size = event.shiftKey ? step * 10 : step;
      const next = Number(event.currentTarget.value) + (event.key === "ArrowUp" ? size : -size);
      setDraft(null);
      if (next >= 0) onCommit(rounded(next));
    }
  }

  return (
    <span className="relative block">
      {prefix ? <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-xs font-semibold text-subtle">{prefix}</span> : null}
      <input
        aria-label={label}
        value={shown}
        inputMode="decimal"
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={(event) => {
          if (draft !== null) commit(event.currentTarget.value);
        }}
        onKeyDown={onKeyDown}
        className={`field py-2 font-mono text-[13px] ${prefix ? "pl-6" : "pl-3"} ${suffix ? "pr-12" : "pr-3"}`}
      />
      {suffix ? <span aria-hidden="true" className="pointer-events-none absolute top-1/2 right-3 max-w-10 -translate-y-1/2 truncate text-[11px] text-subtle">{suffix}</span> : null}
    </span>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="text-[11px] font-medium text-muted">{label}</p>
      <div className="mt-1">{children}</div>
    </div>
  );
}

function QuantityAndPrice({
  name,
  quantity,
  unit,
  unitCents,
  canReadPrices,
  onQuantity,
  onPrice,
}: {
  name: string;
  quantity: number;
  unit: string;
  unitCents: number;
  canReadPrices: boolean;
  onQuantity: (value: number) => void;
  onPrice: (cents: number) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2.5">
      <Field label="Quantity">
        <Cell label={`${name}, quantity`} value={quantity} onCommit={onQuantity} suffix={unitLabel(unit)} />
      </Field>
      <Field label={`Unit price (${unitLabel(unit)})`}>
        {canReadPrices ? (
          <Cell label={`${name}, price per ${unitLabel(unit)}`} value={unitCents / 100} prefix="$" onCommit={(value) => onPrice(Math.round(value * 100))} />
        ) : (
          <div className="field flex items-center justify-between bg-raised/50 py-2 font-mono text-[13px] text-muted">
            <span>{PRICE_DASH}</span>
            <span className="text-[10.5px] font-sans text-subtle">Hidden</span>
          </div>
        )}
      </Field>
    </div>
  );
}

type Tag = { text: string; tone: "accent" | "amber" | "red" | "plain" };

const TAG_TONE: Record<Tag["tone"], string> = {
  accent: "bg-accent-soft text-accent",
  amber: "bg-warn-soft text-warn",
  red: "bg-danger-soft text-danger",
  plain: "bg-raised text-muted",
};

function extraTag(line: Pick<ExtraLine, "source" | "unitCents" | "reason">): Tag | null {
  if (line.unitCents === 0) return { text: "Set price", tone: "red" };
  if (line.source === "new") return { text: "Estimate", tone: "amber" };
  return null;
}

function Meta({ quantity, unit, unitCents, tags, canReadPrices }: { quantity: number; unit: string; unitCents: number; tags: Tag[]; canReadPrices: boolean }) {
  return (
    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] leading-4 text-muted">
      <span className="font-mono text-muted">
        {formatQuantity(quantity)} {unitLabel(unit)} × {formatPrice(unitCents, canReadPrices)}
      </span>
      {tags.map((tag) => (
        <span key={tag.text} className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none font-medium ${TAG_TONE[tag.tone]}`}>
          {tag.text}
        </span>
      ))}
    </span>
  );
}

function ActionButton({
  icon,
  label,
  onClick,
  tone = "plain",
  disabled = false,
  title,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  tone?: "plain" | "danger" | "accent";
  disabled?: boolean;
  title?: string;
}) {
  const color =
    tone === "danger"
      ? "border-transparent text-danger hover:bg-danger-soft"
      : tone === "accent"
        ? "border-accent-line/60 bg-accent-soft/60 text-accent hover:bg-accent-soft"
        : "border-line bg-panel text-muted hover:bg-raised hover:text-ink";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors disabled:pointer-events-none disabled:opacity-40 ${color}`}
    >
      {icon}
      {label}
    </button>
  );
}

type RefBucket = "all" | "catalog" | "material" | "item";

const BUCKET_TABS: { id: RefBucket; label: string; prefix?: string }[] = [
  { id: "all", label: "All" },
  { id: "catalog", label: "Stand", prefix: "catalog:" },
  { id: "material", label: "Boards", prefix: "material:" },
  { id: "item", label: "Other", prefix: "item:" },
];

/** Searchable, category-filtered custom dropdown popover for adding priced items. */
function AddItemPicker({
  refs,
  onSelect,
  onAddCustom,
}: {
  refs: DataRef[];
  onSelect: (ref: string) => void;
  onAddCustom: (name?: string) => void;
}) {
  const canReadPrices = useCanReadPrices();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [bucket, setBucket] = useState<RefBucket>("all");
  const [coords, setCoords] = useState<{ top: number; left: number; placeAbove: boolean } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  function computePosition() {
    const button = buttonRef.current;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const menuWidth = Math.min(340, window.innerWidth - 24);
    const spaceBelow = window.innerHeight - rect.bottom;
    const placeAbove = spaceBelow < 320 && rect.top > spaceBelow;
    const left = Math.max(12, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 12));
    const top = placeAbove ? rect.top - 6 : rect.bottom + 6;
    setCoords({ top, left, placeAbove });
  }

  function toggleMenu() {
    if (open) {
      setOpen(false);
      return;
    }
    setQuery("");
    setBucket("all");
    computePosition();
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => searchRef.current?.focus());

    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    }

    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    }

    function onReposition() {
      computePosition();
    }

    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open]);

  const availableTabs = useMemo(
    () => BUCKET_TABS.filter((tab) => !tab.prefix || refs.some((item) => item.ref.startsWith(tab.prefix!))),
    [refs],
  );

  const filtered = useMemo(() => {
    const activePrefix = BUCKET_TABS.find((tab) => tab.id === bucket)?.prefix;
    const needle = query.trim().toLowerCase();
    return refs.filter((item) => {
      if (activePrefix && !item.ref.startsWith(activePrefix)) return false;
      if (!needle) return true;
      return item.name.toLowerCase().includes(needle) || QUOTE_GROUP_LABEL[item.group].toLowerCase().includes(needle);
    });
  }, [refs, bucket, query]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggleMenu}
        className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
          open
            ? "border-accent bg-accent text-white"
            : "border-accent-line/70 bg-accent-soft/75 text-accent hover:bg-accent-soft"
        }`}
      >
        <Plus size={12.5} strokeWidth={2.5} aria-hidden="true" />
        <span>Item</span>
        <ChevronDown size={12} strokeWidth={2.25} aria-hidden="true" className={`transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && coords && typeof window !== "undefined"
        ? createPortal(
            <div
              ref={menuRef}
              role="dialog"
              aria-label="Add item"
              style={{
                position: "fixed",
                top: coords.top,
                left: coords.left,
                width: Math.min(340, window.innerWidth - 24),
                transform: coords.placeAbove ? "translateY(-100%)" : undefined,
              }}
              className="animate-pop z-50 overflow-hidden rounded-xl border border-line bg-panel shadow-pop"
            >
              <div className="flex items-center gap-2 border-b border-line px-3 py-2">
                <Search size={13.5} strokeWidth={2.2} className="shrink-0 text-subtle" aria-hidden="true" />
                <input
                  ref={searchRef}
                  type="text"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search items…"
                  aria-label="Search items"
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-ink placeholder:text-subtle outline-none"
                />
                {query ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setQuery("");
                      searchRef.current?.focus();
                    }}
                    className="flex h-5 w-5 items-center justify-center rounded text-subtle hover:bg-raised hover:text-ink"
                  >
                    <X size={12} strokeWidth={2.25} aria-hidden="true" />
                  </button>
                ) : null}
              </div>

              {availableTabs.length > 2 ? (
                <div className="flex items-center gap-1 border-b border-line bg-raised/35 px-2.5 py-1.5">
                  {availableTabs.map((tab) => {
                    const active = bucket === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setBucket(tab.id)}
                        className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                          active
                            ? "bg-panel text-accent shadow-2xs ring-1 ring-accent-line/70"
                            : "text-muted hover:bg-panel/60 hover:text-ink"
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              <div role="listbox" className="max-h-[260px] overflow-y-auto p-1.5">
                {filtered.length > 0 ? (
                  filtered.map((item) => {
                    const Icon = GROUP_ICON[item.group];
                    return (
                      <button
                        key={item.ref}
                        type="button"
                        role="option"
                        aria-selected={false}
                        onClick={() => {
                          onSelect(item.ref);
                          setOpen(false);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-raised"
                      >
                        <span
                          aria-hidden="true"
                          className="inline-flex h-5 w-6 shrink-0 items-center justify-center rounded-md border border-accent-line/60 bg-accent-soft/75 text-accent"
                        >
                          <Icon size={11.5} strokeWidth={2.1} />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink">
                          {item.name}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-muted tabular-nums">
                          {formatPrice(item.unitCents, canReadPrices)}
                          <span className="text-subtle">/{unitLabel(item.unit)}</span>
                        </span>
                      </button>
                    );
                  })
                ) : (
                  <p className="px-3 py-6 text-center text-xs text-muted">No matching items</p>
                )}
              </div>

              {query.trim() ? (
                <div className="border-t border-line bg-raised/35 p-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onAddCustom(query.trim());
                      setOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-accent transition-colors hover:bg-accent-soft"
                  >
                    <Plus size={13} strokeWidth={2.5} aria-hidden="true" />
                    <span className="truncate">Add &ldquo;{query.trim()}&rdquo;</span>
                  </button>
                </div>
              ) : null}
            </div>,
            window.document.body,
          )
        : null}
    </>
  );
}

export function CostPanel({
  document,
  costed,
  costing,
  priceBook,
  marginPercent,
  onMargin,
  jobTitle,
  onPreview,
  onDownload,
  onSend,
  downloading,
}: {
  document: DesignDocument;
  costed: CostedJob;
  costing: Costing;
  priceBook: PriceBook;
  marginPercent: number;
  onMargin: (value: number) => void;
  jobTitle: string;
  onPreview: () => void;
  onDownload: () => void;
  onSend?: (quotationId?: string) => void;
  downloading: boolean;
}) {
  const canReadPrices = useCanReadPrices();
  // One row is open for editing at a time.
  const [open, setOpen] = useState<string | null>(null);
  // Workshop cost category boxes start collapsed by default so the summary scans cleanly.
  const [openGroups, setOpenGroups] = useState<ReadonlySet<QuoteGroup>>(() => new Set());
  const [pendingDeleteGroup, setPendingDeleteGroup] = useState<{ group: QuoteGroup; lines: CostLine[] } | null>(null);
  const [deletedGroupUndo, setDeletedGroupUndo] = useState<{ label: string; snapshot: Costing } | null>(null);

  const refs = useMemo(() => dataRefs(priceBook, applyPriceBook(seedCatalog(), priceBook)), [priceBook]);
  const rows = useMemo(
    () => clientSections(document, costed.lines, marginPercent, costing.quote, costing.sections),
    [document, costed.lines, marginPercent, costing.quote, costing.sections],
  );
  const edits = Object.keys(costing.overrides).length;
  const totals = quoteTotals(rows, costing.quote.vatPercent);
  const clientCents = totals.sellCents;
  const marginCents = clientCents - costed.subtotalCents;
  const ready = rows.some((row) => row.sellCents > 0);

  function toggle(key: string) {
    setOpen((current) => (current === key ? null : key));
  }

  function toggleGroup(group: QuoteGroup) {
    setOpenGroups((current) => {
      const next = new Set(current);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  }

  function ensureGroupOpen(group: QuoteGroup) {
    setOpenGroups((current) => {
      if (current.has(group)) return current;
      const next = new Set(current);
      next.add(group);
      return next;
    });
  }

  function deleteGroup(group: QuoteGroup, lines: CostLine[]) {
    const snapshot = getCosting();
    const removedKeys = new Set(lines.map((line) => line.key));
    patch((current) => {
      let next = current;
      for (const line of lines) {
        if (line.origin === "extra") {
          const extra = next.extras.find((item) => extraKey(item.id) === line.key);
          if (extra) next = removeExtra(next, extra.id);
        } else {
          next = setOverride(next, line, { excluded: true });
        }
      }
      return next;
    });
    if (open && removedKeys.has(open)) setOpen(null);
    setOpenGroups((current) => {
      if (!current.has(group)) return current;
      const next = new Set(current);
      next.delete(group);
      return next;
    });
    setPendingDeleteGroup(null);
    setDeletedGroupUndo({
      label: QUOTE_GROUP_LABEL[group],
      snapshot,
    });
  }

  function restoreGroup(lines: CostLine[]) {
    patch((current) => {
      let next = current;
      for (const line of lines) {
        if (line.origin !== "extra" && line.excluded) {
          next = setOverride(next, line, { excluded: false });
        }
      }
      return next;
    });
  }

  function undoDeletedGroup() {
    if (!deletedGroupUndo) return;
    setCosting(deletedGroupUndo.snapshot);
    setDeletedGroupUndo(null);
  }

  // --- Lines the design produces ---------------------------------------------------------------
  function editLine(line: CostLine, change: LineOverride) {
    patch((current) => setOverride(current, line, change));
  }

  function resetLine(line: CostLine) {
    patch((current) => {
      const overrides = { ...current.overrides };
      delete overrides[line.key];
      return { ...current, overrides };
    });
  }

  // --- Lines added to this job ---------------------------------------------------------------
  function updateExtra(id: string, change: Partial<ExtraLine>) {
    patch((current) => ({ ...current, extras: current.extras.map((extra) => (extra.id === id ? { ...extra, ...change } : extra)) }));
  }

  function dropExtra(id: string) {
    setOpen(null);
    patch((current) => removeExtra(current, id));
  }

  /** Keep a new item in the shop's prices, so the next job finds it there. */
  function saveToPrices(extra: ExtraLine) {
    const id = `item-${extra.id}`;
    setPriceBook({ ...priceBook, items: [...priceBook.items, { id, name: extra.description, group: extra.group, unit: extra.unit, priceCents: extra.unitCents }] });
    updateExtra(extra.id, { source: "data", ref: `item:${id}` });
  }

  function addBlank(name?: string) {
    const id = newExtraId();
    patch((current) => ({
      ...current,
      extras: [...current.extras, { id, description: name?.trim() || "New line", group: "other", quantity: 1, unit: "each", unitCents: 0, source: "manual" }],
    }));
    ensureGroupOpen("other");
    setOpen(extraKey(id));
  }

  function addFromPrices(ref: string) {
    const item = refs.find((candidate) => candidate.ref === ref);
    if (!item) return;
    const id = newExtraId();
    patch((current) => ({
      ...current,
      extras: [...current.extras, { id, description: item.name, group: item.group, quantity: 1, unit: item.unit, unitCents: item.unitCents, source: "data", ref: item.ref }],
    }));
    ensureGroupOpen(item.group);
    setOpen(extraKey(id));
  }

  // Organize lines into prioritized tiers (Core build → Other costs), sorted by cost impact, plus review list.
  const { tiers, reviewItems, allGroups } = useMemo(
    () => organizeWorkshopCosts(costed.lines, costing, costed.subtotalCents),
    [costed.lines, costing, costed.subtotalCents],
  );

  const allGroupsOpen = allGroups.length > 0 && allGroups.every((group) => openGroups.has(group));

  function focusCostLine(group: QuoteGroup, lineKey: string) {
    ensureGroupOpen(group);
    setOpen(lineKey);
    window.requestAnimationFrame(() => {
      const el = window.document.querySelector(`[data-cost-line="${CSS.escape(lineKey)}"]`);
      el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }

  return (
    <div className="w-full px-5 py-5 pb-14">
      <div className="rounded-2xl border border-line bg-panel shadow-soft">
        {/* 1. Minimal price summary & primary quotation actions */}
        <header className="border-b border-line px-6 py-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[11px] font-medium tracking-wide text-muted uppercase">Client price</p>
              <div className="mt-1 flex flex-wrap items-baseline gap-2.5">
                <p className="font-mono text-[30px] leading-none font-semibold tracking-tight text-brand-navy tabular-nums">
                  {formatPrice(clientCents, canReadPrices)}
                </p>
                {costing.quote.vatPercent > 0 ? (
                  <span className="font-mono text-xs font-medium text-muted tabular-nums">
                    +{costing.quote.vatPercent}% VAT ({formatPrice(totals.grandTotalCents, canReadPrices)})
                  </span>
                ) : null}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button type="button" onClick={onPreview} disabled={!ready} className="btn btn-secondary h-8.5 px-3 text-xs">
                <Eye size={13.5} strokeWidth={2.1} aria-hidden="true" />
                Preview
              </button>
              {canReadPrices ? (
                <>
                  <button type="button" onClick={onDownload} disabled={!ready || downloading} className="btn btn-secondary h-8.5 px-3 text-xs">
                    {downloading ? <BrandMark size={14} spinning /> : <Download size={13.5} strokeWidth={2.1} aria-hidden="true" />}
                    {downloading ? "Preparing…" : "PDF"}
                  </button>
                  {onSend ? (
                    <button type="button" onClick={() => onSend()} disabled={!ready || downloading} className="btn btn-primary h-8.5 px-3.5 text-xs">
                      <Send size={13} strokeWidth={2.1} aria-hidden="true" />
                      Send
                    </button>
                  ) : null}
                </>
              ) : null}
            </div>
          </div>

          <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line/70 pt-3 text-xs">
            <div className="flex items-baseline gap-1.5">
              <span className="text-muted">Cost</span>
              <span className="font-mono text-[13px] font-semibold text-ink tabular-nums">{formatPrice(costed.subtotalCents, canReadPrices)}</span>
            </div>
            <span aria-hidden="true" className="h-3.5 w-px bg-line" />
            {canReadPrices ? (
              <label className="flex items-center gap-1.5" title="Margin added on top of workshop cost">
                <span className="text-muted">Margin</span>
                <span className="inline-flex items-center rounded-md border border-line bg-raised/50 px-1.5 py-0.5 focus-within:border-accent focus-within:bg-panel">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={marginPercent}
                    onChange={(event) => onMargin(Number(event.target.value))}
                    aria-label="Margin percent"
                    className="w-9 bg-transparent text-right font-mono text-[12.5px] font-semibold text-ink outline-none"
                  />
                  <span className="ml-0.5 text-[11px] font-medium text-muted">%</span>
                </span>
                <span className="font-mono text-[12.5px] font-medium text-accent tabular-nums">
                  {marginCents >= 0 ? "+" : ""}{formatPrice(marginCents, canReadPrices)}
                </span>
              </label>
            ) : (
              <div className="flex items-baseline gap-1.5">
                <span className="text-muted">Margin</span>
                <span className="font-mono text-[13px] font-semibold text-muted tabular-nums">{PRICE_DASH}</span>
              </div>
            )}
          </div>
        </header>

        {/* 2. Quotation items (price only) */}
        <QuoteSections rows={rows} quote={costing.quote} jobTitle={jobTitle} onSendQuote={onSend} />

        {/* 3. Workshop costs (collapsible category boxes) */}
        <section aria-labelledby="costs-title" className="px-6 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="costs-title" className="text-[13.5px] font-semibold tracking-tight text-ink">
              Workshop costs
            </h3>
            <div className="flex items-center gap-1.5">
              <AddItemPicker refs={refs} onSelect={addFromPrices} onAddCustom={addBlank} />
              <button
                type="button"
                onClick={() => addBlank()}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:bg-raised"
              >
                <Plus size={12.5} strokeWidth={2.5} aria-hidden="true" />
                Custom
              </button>
              {allGroups.length > 1 ? (
                <button
                  type="button"
                  onClick={() => setOpenGroups(allGroupsOpen ? new Set() : new Set(allGroups))}
                  aria-label={allGroupsOpen ? "Collapse all categories" : "Expand all categories"}
                  title={allGroupsOpen ? "Collapse all" : "Expand all"}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-panel text-muted transition-colors hover:bg-raised hover:text-ink"
                >
                  {allGroupsOpen ? (
                    <ChevronsDownUp size={13.5} strokeWidth={2.1} aria-hidden="true" />
                  ) : (
                    <ChevronsUpDown size={13.5} strokeWidth={2.1} aria-hidden="true" />
                  )}
                </button>
              ) : null}
              {edits > 0 ? (
                <button
                  type="button"
                  onClick={() => patch((current) => ({ ...current, overrides: {} }))}
                  aria-label="Reset changes"
                  title={`Reset ${edits} ${edits === 1 ? "change" : "changes"}`}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-panel text-muted transition-colors hover:bg-raised hover:text-ink"
                >
                  <Undo2 size={13} strokeWidth={2.2} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>

          {deletedGroupUndo ? (
            <div role="status" className="animate-rise mt-3 flex items-center justify-between gap-2 rounded-xl border border-line bg-raised/60 px-3 py-2 text-xs text-muted">
              <span className="min-w-0 truncate">
                Removed <strong className="font-semibold text-ink">{deletedGroupUndo.label}</strong>
              </span>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={undoDeletedGroup}
                  className="flex items-center gap-1 rounded-md px-2 py-1 font-semibold text-accent transition-colors hover:bg-accent-soft"
                >
                  <Undo2 size={12} strokeWidth={2.25} aria-hidden="true" />
                  Undo
                </button>
                <button
                  type="button"
                  aria-label="Dismiss"
                  onClick={() => setDeletedGroupUndo(null)}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-subtle transition-colors hover:bg-panel hover:text-ink"
                >
                  <X size={12} strokeWidth={2.25} aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : null}

          {costed.lines.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-line bg-raised/30 px-4 py-8 text-center text-xs text-muted">
              No costs yet
            </p>
          ) : (
            <div className="mt-3 space-y-3">
              {tiers.map((tier) => {
                const isCore = tier.id === "core";
                return (
                  <div key={tier.id} className="overflow-hidden rounded-xl border border-line bg-panel">
                    <div className="flex items-center justify-between gap-2 border-b border-line bg-raised/45 px-3.5 py-2">
                      <div className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${isCore ? "bg-accent" : "bg-subtle/70"}`}
                        />
                        <span
                          className={`text-[11px] font-semibold tracking-[0.05em] uppercase ${
                            isCore ? "text-brand-navy dark:text-ink" : "text-muted"
                          }`}
                        >
                          {tier.label}
                        </span>
                      </div>
                      <div className="flex items-baseline gap-2 font-mono text-[12px] tabular-nums">
                        {canReadPrices && tier.sharePercent > 0 ? (
                          <span className="text-[11px] text-subtle">{tier.sharePercent}%</span>
                        ) : null}
                        <span className="font-semibold text-ink">{formatPrice(tier.totalCents, canReadPrices)}</span>
                      </div>
                    </div>

                    <div className="divide-y divide-line/70">
                      {tier.groups.map(({ group, lines, totalCents, sharePercent, allExcluded, missingPriceCount, estimateCount }) => {
                        const isGroupOpen = openGroups.has(group);
                        const GroupIcon = GROUP_ICON[group];
                        return (
                          <div key={group}>
                            <div className={`flex items-center transition-colors ${isGroupOpen ? "bg-raised/45" : "hover:bg-raised/35"}`}>
                              <button
                                type="button"
                                aria-expanded={isGroupOpen}
                                onClick={() => toggleGroup(group)}
                                className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2.5 text-left"
                              >
                                <ChevronRight
                                  size={13.5}
                                  strokeWidth={2.25}
                                  aria-hidden="true"
                                  className={`shrink-0 text-subtle transition-transform duration-150 ${isGroupOpen ? "rotate-90 text-accent" : ""}`}
                                />
                                <span
                                  aria-hidden="true"
                                  className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${
                                    allExcluded
                                      ? "border-line bg-raised text-subtle"
                                      : isCore
                                        ? "border-accent-line/60 bg-accent-soft/80 text-accent"
                                        : "border-line bg-raised/70 text-muted"
                                  }`}
                                >
                                  <GroupIcon size={12.5} strokeWidth={2.1} />
                                </span>
                                <span className="flex min-w-0 flex-1 items-center gap-2">
                                  <span
                                    className={`truncate text-[13px] tracking-tight ${
                                      allExcluded
                                        ? "font-medium text-subtle line-through"
                                        : isCore
                                          ? "font-semibold text-ink"
                                          : "font-medium text-ink"
                                    }`}
                                  >
                                    {QUOTE_GROUP_LABEL[group]}
                                  </span>
                                  {canReadPrices && missingPriceCount > 0 ? (
                                    <span className="shrink-0 rounded-full bg-danger-soft px-1.5 py-0.5 text-[10px] leading-none font-medium text-danger">
                                      Set price
                                    </span>
                                  ) : canReadPrices && estimateCount > 0 ? (
                                    <span className="shrink-0 rounded-full bg-warn-soft px-1.5 py-0.5 text-[10px] leading-none font-medium text-warn">
                                      Estimate
                                    </span>
                                  ) : null}
                                </span>
                                {canReadPrices && !allExcluded && sharePercent > 0 ? (
                                  <span className="hidden items-center gap-1.5 sm:inline-flex" title={`${sharePercent}% of workshop cost`}>
                                    <span className="h-1 w-9 overflow-hidden rounded-full bg-raised" aria-hidden="true">
                                      <span
                                        className={`block h-full rounded-full ${isCore ? "bg-accent" : "bg-subtle/50"}`}
                                        style={{ width: `${Math.max(8, Math.min(100, sharePercent))}%` }}
                                      />
                                    </span>
                                    <span className="w-7 text-right font-mono text-[11px] text-subtle tabular-nums">{sharePercent}%</span>
                                  </span>
                                ) : null}
                                <span
                                  className={`ml-1 shrink-0 font-mono text-[13px] font-semibold tabular-nums ${
                                    allExcluded ? "text-subtle line-through" : "text-ink"
                                  }`}
                                >
                                  {formatPrice(totalCents, canReadPrices)}
                                </span>
                              </button>
                              {allExcluded ? (
                                <button
                                  type="button"
                                  onClick={() => restoreGroup(lines)}
                                  aria-label={`Restore ${QUOTE_GROUP_LABEL[group]}`}
                                  title={`Restore ${QUOTE_GROUP_LABEL[group]}`}
                                  className="mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-accent-soft hover:text-accent"
                                >
                                  <Undo2 size={13} strokeWidth={2.25} aria-hidden="true" />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setPendingDeleteGroup({ group, lines })}
                                  aria-label={`Delete ${QUOTE_GROUP_LABEL[group]}`}
                                  title={`Delete ${QUOTE_GROUP_LABEL[group]}`}
                                  className="mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-subtle transition-colors hover:bg-danger-soft hover:text-danger"
                                >
                                  <Trash2 size={13.5} strokeWidth={2} aria-hidden="true" />
                                </button>
                              )}
                            </div>

                            {isGroupOpen ? (
                              <ul className="divide-y divide-line/70 border-t border-line/80 bg-raised/15">
                                {lines.map((line) => {
                                  const extra = line.origin === "extra" ? costing.extras.find((item) => extraKey(item.id) === line.key) : undefined;
                                  const editing = open === line.key;
                                  const tags: Tag[] = [];
                                  if (line.excluded) tags.push({ text: "Hidden", tone: "plain" });
                                  if ((canReadPrices && line.priceEdited) || line.quantityEdited) tags.push({ text: "Edited", tone: "accent" });
                                  const tag = canReadPrices && extra ? extraTag(extra) : null;
                                  if (tag) tags.push(tag);
                                  return (
                                    <li
                                      key={line.key}
                                      data-cost-line={line.key}
                                      className={editing ? "bg-accent-soft/20" : "transition-colors hover:bg-raised/35"}
                                    >
                                      <div className="group flex items-start">
                                        <button
                                          type="button"
                                          aria-expanded={editing}
                                          onClick={() => toggle(line.key)}
                                          className="flex min-w-0 flex-1 items-start gap-3 py-2.5 pr-3 pl-9 text-left"
                                        >
                                          <span className="min-w-0 flex-1">
                                            <span className={`block text-[13px] leading-5 font-medium ${line.excluded ? "text-subtle line-through" : "text-ink"}`}>
                                              {line.description}
                                            </span>
                                            <Meta quantity={line.quantity} unit={line.unit} unitCents={line.unitCostCents} tags={tags} canReadPrices={canReadPrices} />
                                          </span>
                                          <span className={`shrink-0 pt-0.5 font-mono text-[13px] font-semibold tabular-nums ${line.excluded ? "text-subtle line-through" : "text-ink"}`}>
                                            {formatPrice(line.totalCents, canReadPrices)}
                                          </span>
                                        </button>
                                        {extra ? (
                                          <button
                                            type="button"
                                            onClick={() => dropExtra(extra.id)}
                                            aria-label={`Remove ${extra.description}`}
                                            title="Remove"
                                            className="mt-2 mr-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-subtle opacity-60 transition hover:bg-danger-soft hover:text-danger group-hover:opacity-100 focus-visible:opacity-100"
                                          >
                                            <Trash2 size={13.5} strokeWidth={2} aria-hidden="true" />
                                          </button>
                                        ) : null}
                                      </div>
                                      {editing ? (
                                        <div className="mx-3 mb-3 space-y-3 rounded-xl border border-accent-line/70 bg-panel p-3.5 shadow-soft">
                                          {extra && extra.source !== "data" ? (
                                            <Field label="Name">
                                              <input
                                                key={`${extra.id}:${extra.description}`}
                                                defaultValue={extra.description}
                                                aria-label="Line name"
                                                maxLength={160}
                                                onBlur={(event) => {
                                                  const description = event.currentTarget.value.trim();
                                                  if (description && description !== extra.description) updateExtra(extra.id, { description });
                                                  else event.currentTarget.value = extra.description;
                                                }}
                                                onKeyDown={(event) => {
                                                  if (event.key === "Enter") event.currentTarget.blur();
                                                }}
                                                className="field py-2 text-[13px]"
                                              />
                                            </Field>
                                          ) : null}
                                          <QuantityAndPrice
                                            name={line.description}
                                            quantity={line.quantity}
                                            unit={line.unit}
                                            unitCents={line.unitCostCents}
                                            canReadPrices={canReadPrices}
                                            onQuantity={(quantity) => (extra ? updateExtra(extra.id, { quantity }) : editLine(line, { quantity }))}
                                            onPrice={(unitCents) => (extra ? updateExtra(extra.id, { unitCents }) : editLine(line, { unitCents }))}
                                          />
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            {(canReadPrices && line.priceEdited) || line.quantityEdited ? (
                                              <ActionButton
                                                icon={<Undo2 size={12.5} strokeWidth={2} aria-hidden="true" />}
                                                label="Reset"
                                                onClick={() => resetLine(line)}
                                              />
                                            ) : null}
                                            {!extra ? (
                                              <ActionButton
                                                icon={line.excluded ? <Eye size={12.5} strokeWidth={2} aria-hidden="true" /> : <EyeOff size={12.5} strokeWidth={2} aria-hidden="true" />}
                                                label={line.excluded ? "Include" : "Exclude"}
                                                onClick={() => editLine(line, { excluded: !line.excluded })}
                                              />
                                            ) : null}
                                            {canReadPrices && extra && extra.source !== "data" ? (
                                              <ActionButton
                                                icon={<BookmarkPlus size={12.5} strokeWidth={2} aria-hidden="true" />}
                                                label="Save price"
                                                tone="accent"
                                                disabled={extra.unitCents === 0}
                                                title={extra.unitCents === 0 ? "Set a price first" : "Save to your price book"}
                                                onClick={() => saveToPrices(extra)}
                                              />
                                            ) : null}
                                            {extra ? (
                                              <ActionButton
                                                icon={<Trash2 size={12.5} strokeWidth={2} aria-hidden="true" />}
                                                label="Remove"
                                                tone="danger"
                                                onClick={() => dropExtra(extra.id)}
                                              />
                                            ) : null}
                                          </div>
                                        </div>
                                      ) : null}
                                    </li>
                                  );
                                })}
                              </ul>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {canReadPrices && reviewItems.length > 0 ? (
                <div className="overflow-hidden rounded-xl border border-line bg-panel">
                  <div className="flex items-center justify-between gap-2 border-b border-line bg-warn-soft/55 px-3.5 py-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          reviewItems.some((item) => item.kind === "missing") ? "bg-danger" : "bg-warn"
                        }`}
                      />
                      <span className="text-[11px] font-semibold tracking-[0.05em] text-warn uppercase">
                        {reviewItems.some((item) => item.kind === "missing") ? "Needs pricing & estimates" : "Estimated"}
                      </span>
                    </div>
                    <span className="font-mono text-[12px] font-semibold text-ink tabular-nums">
                      {formatPrice(reviewItems.reduce((sum, item) => sum + item.line.totalCents, 0), canReadPrices)}
                    </span>
                  </div>
                  <div className="divide-y divide-line/65">
                    {reviewItems.map(({ line, kind }) => (
                      <button
                        key={line.key}
                        type="button"
                        onClick={() => focusCostLine(line.group, line.key)}
                        className="flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left transition-colors hover:bg-raised/45"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12.5px] font-medium text-ink">{line.description}</span>
                          <span className="block text-[11px] text-subtle">{QUOTE_GROUP_LABEL[line.group]}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          {kind === "missing" ? (
                            <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[10.5px] font-medium text-danger">
                              Set price
                            </span>
                          ) : (
                            <span className="font-mono text-[12.5px] font-semibold text-ink tabular-nums">
                              {formatPrice(line.totalCents, canReadPrices)}
                            </span>
                          )}
                          <ChevronRight size={13} strokeWidth={2.1} className="text-subtle" aria-hidden="true" />
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </section>
      </div>

      {pendingDeleteGroup ? (
        <DeleteGroupDialog
          label={QUOTE_GROUP_LABEL[pendingDeleteGroup.group]}
          totalCents={pendingDeleteGroup.lines.reduce((sum, line) => sum + (line.excluded ? 0 : line.totalCents), 0)}
          canReadPrices={canReadPrices}
          onCancel={() => setPendingDeleteGroup(null)}
          onConfirm={() => deleteGroup(pendingDeleteGroup.group, pendingDeleteGroup.lines)}
        />
      ) : null}
    </div>
  );
}

/** Confirmation dialog before deleting an entire workshop cost category box. */
function DeleteGroupDialog({
  label,
  totalCents,
  canReadPrices,
  onCancel,
  onConfirm,
}: {
  label: string;
  totalCents: number;
  canReadPrices: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  if (typeof window === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-cost-group-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div className="animate-pop w-full max-w-[340px] rounded-2xl border border-line bg-panel p-5 shadow-pop">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-danger-soft text-danger" aria-hidden="true">
            <Trash2 size={16} strokeWidth={2} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="delete-cost-group-title" className="text-[15px] font-semibold tracking-tight text-ink">
              Delete {label}?
            </h2>
            <p className="mt-1 font-mono text-xs text-muted tabular-nums">
              {formatPrice(totalCents, canReadPrices)}
            </p>
          </div>
        </div>
        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-line bg-panel px-3.5 py-2 text-xs font-medium text-ink transition-colors hover:bg-raised"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="flex items-center gap-1.5 rounded-xl bg-danger px-3.5 py-2 text-xs font-semibold text-white shadow-soft transition-opacity hover:opacity-90"
          >
            <Trash2 size={13} strokeWidth={2.25} aria-hidden="true" />
            Delete
          </button>
        </div>
      </div>
    </div>,
    window.document.body,
  );
}
