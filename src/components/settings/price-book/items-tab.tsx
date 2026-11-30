"use client";

import { ChevronDown, ChevronRight, Copy, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { SelectField } from "@/components/workspace/fields";
import { getPriceBook, getServerPriceBook, setPriceBook, subscribePriceBook } from "@/lib/studio/price-book";
import type { PriceItem } from "@/lib/systems/materials";
import { QUOTE_GROUPS, QUOTE_GROUP_LABEL, type QuoteGroup } from "@/lib/systems/types";
import {
  BulkBar,
  bulkButton,
  bulkDangerButton,
  CategoryRail,
  Drawer,
  EmptyState,
  Highlight,
  Num,
  TextInput,
  type TabProps,
} from "./controls";
import { itemMatches, newId } from "./search";

/** readPriceBook drops the whole book when this list is longer, so the page stops at the schema cap. */
const MAX_ITEMS = 300;
const MAX_CENTS = 100_000_000;

const UNIT_SUGGESTIONS = ["each", "box", "pack", "roll", "set", "sheet", "m", "m²", "liter", "kg", "hour", "day", "trip"] as const;

const SORTS = [
  { value: "name", label: "Name" },
  { value: "price-asc", label: "Price low to high" },
  { value: "price-desc", label: "Price high to low" },
] as const;

type SortId = (typeof SORTS)[number]["value"];
type ItemPatch = Partial<Pick<PriceItem, "name" | "group" | "unit" | "priceCents">>;

function isQuoteGroup(value: string): value is QuoteGroup {
  return (QUOTE_GROUPS as readonly string[]).includes(value);
}

function isSort(value: string): value is SortId {
  return SORTS.some((option) => option.value === value);
}

function clampCents(cents: number) {
  if (!Number.isFinite(cents)) return 0;
  return Math.min(MAX_CENTS, Math.max(0, Math.round(cents)));
}

function dollarsToCents(dollars: number) {
  return clampCents(Math.round((dollars + Number.EPSILON) * 100));
}

function perUnit(unit: string) {
  return `per ${unit === "m2" ? "m²" : unit}`;
}

function copyName(name: string) {
  const suffix = " (copy)";
  return `${name.slice(0, 100 - suffix.length)}${suffix}`;
}

function byName(a: PriceItem, b: PriceItem) {
  return a.name.localeCompare(b.name, undefined, { numeric: true });
}

function sortItems(items: PriceItem[], sort: SortId) {
  return [...items].sort((a, b) => {
    if (sort === "price-asc") return a.priceCents - b.priceCents || byName(a, b);
    if (sort === "price-desc") return b.priceCents - a.priceCents || byName(a, b);
    return byName(a, b);
  });
}

function isControl(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest("input, button, a, select, textarea, label"));
}

function RowCheck({
  checked,
  indeterminate = false,
  label,
  onChange,
}: {
  checked: boolean;
  indeterminate?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      aria-label={label}
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => onChange(event.target.checked)}
      className="size-3.5 accent-[var(--color-accent)]"
    />
  );
}

function UnitField({ value, onCommit }: { value: string; onCommit: (value: string) => void }) {
  const listId = useId();
  return (
    <label className="block">
      <span className="eyebrow">Unit</span>
      <input
        key={value}
        defaultValue={value}
        list={listId}
        maxLength={20}
        onClick={(event) => event.stopPropagation()}
        onBlur={(event) => {
          const next = event.currentTarget.value.trim();
          if (next && next !== value) onCommit(next);
          else event.currentTarget.value = value;
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          else if (event.key === "Escape") {
            event.stopPropagation();
            event.currentTarget.value = value;
            event.currentTarget.blur();
          }
        }}
        className="field mt-1.5"
      />
      <datalist id={listId}>
        {UNIT_SUGGESTIONS.map((unit) => (
          <option key={unit} value={unit} />
        ))}
      </datalist>
    </label>
  );
}

function AdjustPrice({ onApply }: { onApply: (percent: number) => void }) {
  const [value, setValue] = useState("");
  const percent = Number(value.trim().replace(/%$/, ""));
  const ready = value.trim() !== "" && Number.isFinite(percent) && percent !== 0;
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        onApply(percent);
        setValue("");
      }}
    >
      <label className="relative block w-16">
        <span className="sr-only">Adjust price by percent</span>
        <input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          inputMode="decimal"
          placeholder="±0"
          maxLength={8}
          className="field py-1.5 pr-6 pl-2.5 font-mono text-xs"
        />
        <span aria-hidden="true" className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[11px] text-subtle">
          %
        </span>
      </label>
      <button type="submit" className={bulkButton} disabled={!ready}>
        Apply
      </button>
    </form>
  );
}

function ItemDrawer({
  item,
  autoFocusName,
  onClose,
  onChange,
  onDuplicate,
  onDelete,
}: {
  item: PriceItem;
  autoFocusName: boolean;
  onClose: () => void;
  onChange: (patch: ItemPatch) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const groupId = useId();
  return (
    <Drawer
      title={item.name}
      subtitle={QUOTE_GROUP_LABEL[item.group]}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onDuplicate}>
            Duplicate
          </button>
          <button type="button" className="btn ml-auto text-danger hover:bg-danger-soft" onClick={onDelete}>
            Delete
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <TextInput label="Name" value={item.name} maxLength={100} autoFocus={autoFocusName} onCommit={(name) => onChange({ name })} />
        <div>
          <span className="eyebrow" id={groupId}>
            Group
          </span>
          <div className="mt-1.5">
            <SelectField
              aria-labelledby={groupId}
              value={item.group}
              onChange={(event) => {
                if (isQuoteGroup(event.target.value)) onChange({ group: event.target.value });
              }}
            >
              {QUOTE_GROUPS.map((group) => (
                <option key={group} value={group}>
                  {QUOTE_GROUP_LABEL[group]}
                </option>
              ))}
            </SelectField>
          </div>
        </div>
        <UnitField value={item.unit} onCommit={(unit) => onChange({ unit })} />
        <Num label="Price" prefix="$" step={1} value={item.priceCents / 100} onCommit={(dollars) => onChange({ priceCents: dollarsToCents(dollars) })} />
      </div>
    </Drawer>
  );
}

export function ItemsTab({ query, notify }: TabProps) {
  const book = useSyncExternalStore(subscribePriceBook, getPriceBook, getServerPriceBook);
  const [group, setGroup] = useState<QuoteGroup | null>(null);
  const [sort, setSort] = useState<SortId>("name");
  const [noPrice, setNoPrice] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<QuoteGroup>>(() => new Set());
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);

  const searched = useMemo(() => book.items.filter((item) => itemMatches(item, query)), [book.items, query]);
  const noPriceCount = useMemo(
    () => searched.filter((item) => (group === null || item.group === group) && item.priceCents === 0).length,
    [searched, group],
  );
  const cards = useMemo(() => {
    return QUOTE_GROUPS.flatMap((id) => {
      if (group && group !== id) return [];
      const rows = sortItems(
        searched.filter((item) => item.group === id && (!noPrice || item.priceCents === 0)),
        sort,
      );
      return rows.length > 0 ? [{ id, label: QUOTE_GROUP_LABEL[id], rows }] : [];
    });
  }, [searched, group, noPrice, sort]);
  const visibleIds = useMemo(() => cards.flatMap((card) => card.rows.map((row) => row.id)), [cards]);
  const visibleKey = visibleIds.join("\0");
  const [seenRows, setSeenRows] = useState(visibleKey);
  if (seenRows !== visibleKey) {
    setSeenRows(visibleKey);
    setSelected((current) => {
      if (current.size === 0) return current;
      const allowed = new Set(visibleIds);
      for (const id of current) {
        if (!allowed.has(id)) return new Set([...current].filter((itemId) => allowed.has(itemId)));
      }
      return current;
    });
  }
  const entries = useMemo(
    () =>
      QUOTE_GROUPS.map((id) => ({
        id,
        label: QUOTE_GROUP_LABEL[id],
        count: searched.filter((item) => item.group === id).length,
      })).filter((entry) => entry.count > 0 || entry.id === group),
    [searched, group],
  );

  useEffect(() => {
    if (!focusId) return;
    const frame = requestAnimationFrame(() => setFocusId(null));
    return () => cancelAnimationFrame(frame);
  }, [focusId]);

  const openItem = openId ? (book.items.find((item) => item.id === openId) ?? null) : null;
  if (openId && !openItem) setOpenId(null);
  // The chip hides at 0, so a no-price filter with nothing left to show would leave an empty list.
  if (noPrice && noPriceCount === 0) setNoPrice(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || openId) return;
      const target = event.target;
      if (target instanceof Element && target.closest("input, textarea, select, [contenteditable=true]")) return;
      setSelected((current) => (current.size === 0 ? current : new Set()));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId]);

  function expand(id: QuoteGroup) {
    setCollapsed((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }

  function changeItem(id: string, patch: ItemPatch) {
    const current = getPriceBook();
    let changed = false;
    const items = current.items.map((item) => {
      if (item.id !== id) return item;
      const next: PriceItem = {
        ...item,
        ...patch,
        name: (patch.name ?? item.name).trim().slice(0, 100),
        unit: (patch.unit ?? item.unit).trim().slice(0, 20),
        priceCents: patch.priceCents === undefined ? item.priceCents : clampCents(patch.priceCents),
      };
      if (!next.name || !next.unit) return item;
      if (next.name === item.name && next.group === item.group && next.unit === item.unit && next.priceCents === item.priceCents) return item;
      changed = true;
      return next;
    });
    if (changed) setPriceBook({ ...current, items });
  }

  function addItem() {
    const current = getPriceBook();
    if (current.items.length >= MAX_ITEMS) {
      notify("This list holds 300 items.");
      return;
    }
    const item: PriceItem = { id: newId("item"), name: "New item", group: group ?? "other", unit: "each", priceCents: 0 };
    setPriceBook({ ...current, items: [...current.items, item] });
    setOpenId(item.id);
    setFocusId(item.id);
    expand(item.group);
  }

  function duplicate(item: PriceItem) {
    const current = getPriceBook();
    if (current.items.length >= MAX_ITEMS) {
      notify("This list holds 300 items.");
      return;
    }
    const copy: PriceItem = { ...item, id: newId("item"), name: copyName(item.name) };
    const index = current.items.findIndex((row) => row.id === item.id);
    const items = [...current.items];
    items.splice(index < 0 ? items.length : index + 1, 0, copy);
    setPriceBook({ ...current, items });
    setOpenId(copy.id);
    setFocusId(copy.id);
    expand(copy.group);
    notify(`Duplicated “${item.name}”`, () => {
      const latest = getPriceBook();
      setPriceBook({ ...latest, items: latest.items.filter((row) => row.id !== copy.id) });
    });
  }

  function remove(ids: Iterable<string>) {
    const idSet = ids instanceof Set ? ids : new Set(ids);
    if (idSet.size === 0) return;
    const current = getPriceBook();
    const removed = current.items.flatMap((item, index) => (idSet.has(item.id) ? [{ item, index }] : []));
    if (removed.length === 0) return;
    setPriceBook({ ...current, items: current.items.filter((item) => !idSet.has(item.id)) });
    setSelected((currentSelected) => {
      let changed = false;
      const next = new Set(currentSelected);
      for (const id of idSet) {
        if (next.delete(id)) changed = true;
      }
      return changed ? next : currentSelected;
    });
    if (openId && idSet.has(openId)) setOpenId(null);
    const count = removed.length;
    notify(count === 1 ? `Deleted “${removed[0].item.name}”` : `Deleted ${count} items`, () => {
      const latest = getPriceBook();
      const items = [...latest.items];
      const have = new Set(items.map((item) => item.id));
      // Lowest index first, so each later index still lands where it was.
      for (const { item, index } of removed) {
        if (have.has(item.id)) continue;
        items.splice(Math.min(index, items.length), 0, item);
        have.add(item.id);
      }
      setPriceBook({ ...latest, items });
    });
  }

  function moveSelected(nextGroup: QuoteGroup) {
    const current = getPriceBook();
    const previous: { id: string; group: QuoteGroup }[] = [];
    const items = current.items.map((item) => {
      if (!selected.has(item.id) || item.group === nextGroup) return item;
      previous.push({ id: item.id, group: item.group });
      return { ...item, group: nextGroup };
    });
    if (previous.length === 0) return;
    setPriceBook({ ...current, items });
    const count = previous.length;
    notify(`Moved ${count} ${count === 1 ? "item" : "items"} to ${QUOTE_GROUP_LABEL[nextGroup]}`, () => {
      const latest = getPriceBook();
      const byId = new Map(previous.map((entry) => [entry.id, entry.group]));
      setPriceBook({
        ...latest,
        items: latest.items.map((item) => {
          const restored = byId.get(item.id);
          return restored === undefined ? item : { ...item, group: restored };
        }),
      });
    });
  }

  function adjustSelected(percent: number) {
    const current = getPriceBook();
    const previous: { id: string; priceCents: number }[] = [];
    const items = current.items.map((item) => {
      if (!selected.has(item.id)) return item;
      const priceCents = clampCents(Math.round((item.priceCents * (100 + percent)) / 100));
      if (priceCents === item.priceCents) return item;
      previous.push({ id: item.id, priceCents: item.priceCents });
      return { ...item, priceCents };
    });
    if (previous.length === 0) return;
    setPriceBook({ ...current, items });
    const count = previous.length;
    const amount = Number.isInteger(percent) ? String(percent) : String(Math.round(percent * 100) / 100);
    notify(`Adjusted ${count} ${count === 1 ? "price" : "prices"} by ${amount}%`, () => {
      const latest = getPriceBook();
      const byId = new Map(previous.map((entry) => [entry.id, entry.priceCents]));
      setPriceBook({
        ...latest,
        items: latest.items.map((item) => {
          const priceCents = byId.get(item.id);
          return priceCents === undefined ? item : { ...item, priceCents };
        }),
      });
    });
  }

  function toggleCard(ids: string[], on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  function clearFilters() {
    setGroup(null);
    setSort("name");
    setNoPrice(false);
  }

  const trimmedQuery = query.trim();

  return (
    <>
      {book.items.length === 0 ? (
        <EmptyState
          title="No items yet"
          detail="Add the hooks, screws, tape, lighting, labor, and transport a job can buy."
          action={
            <button type="button" className="btn btn-primary" onClick={addItem}>
              <Plus size={15} strokeWidth={2.25} aria-hidden="true" />
              Add item
            </button>
          }
        />
      ) : (
        <div className="flex gap-8">
          <CategoryRail label="Item groups" entries={entries} total={searched.length} active={group} onSelect={(id) => setGroup(id && isQuoteGroup(id) ? id : null)} />
          <div className="min-w-0 flex-1">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <div className="w-48">
                <SelectField
                  compact
                  aria-label="Sort"
                  value={sort}
                  onChange={(event) => {
                    if (isSort(event.target.value)) setSort(event.target.value);
                  }}
                >
                  {SORTS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </SelectField>
              </div>
              {noPriceCount > 0 ? (
                <button
                  type="button"
                  aria-pressed={noPrice}
                  onClick={() => setNoPrice((on) => !on)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${noPrice ? "border-transparent bg-warn-soft text-warn" : "border-line bg-panel text-muted hover:text-ink"}`}
                >
                  No price
                  <span className="font-mono text-[11px]">{noPriceCount}</span>
                </button>
              ) : null}
              <button type="button" className="btn btn-primary ml-auto" onClick={addItem}>
                <Plus size={15} strokeWidth={2.25} aria-hidden="true" />
                Add item
              </button>
            </div>

            {cards.length === 0 ? (
              <EmptyState
                title="No items match"
                detail={
                  trimmedQuery
                    ? `Nothing matches “${trimmedQuery}”. Try a different search, or clear the filters on this tab.`
                    : "Clear the filters on this tab to see every item."
                }
                action={
                  <button type="button" className="btn btn-secondary" onClick={clearFilters}>
                    Clear filters
                  </button>
                }
              />
            ) : (
              <div className="space-y-4">
                {cards.map((card) => {
                  const ids = card.rows.map((row) => row.id);
                  const selectedCount = ids.filter((id) => selected.has(id)).length;
                  const allSelected = selectedCount === ids.length;
                  const folded = collapsed.has(card.id);
                  return (
                    <section key={card.id} aria-label={card.label} className="overflow-hidden rounded-2xl border border-line bg-panel shadow-soft">
                      <div className="flex items-center gap-3 px-4 py-3">
                        <RowCheck
                          checked={allSelected}
                          indeterminate={selectedCount > 0 && !allSelected}
                          label={`Select all ${card.label}`}
                          onChange={(on) => toggleCard(ids, on)}
                        />
                        <button
                          type="button"
                          aria-expanded={!folded}
                          onClick={() =>
                            setCollapsed((current) => {
                              const next = new Set(current);
                              if (next.has(card.id)) next.delete(card.id);
                              else next.add(card.id);
                              return next;
                            })
                          }
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <span className="truncate text-[13px] font-semibold">{card.label}</span>
                          <span className="font-mono text-[11px] text-subtle">{card.rows.length}</span>
                          <ChevronDown size={15} strokeWidth={2.25} aria-hidden="true" className={`ml-auto shrink-0 text-subtle transition-transform ${folded ? "-rotate-90" : ""}`} />
                        </button>
                      </div>
                      {folded ? null : (
                        <table className="w-full table-fixed border-t border-line text-left text-[13px]">
                          <thead className="eyebrow text-left">
                            <tr>
                              <th className="w-10 px-4 py-2.5 font-semibold">
                                <span className="sr-only">Select</span>
                              </th>
                              <th className="px-2 py-2.5 font-semibold">Name</th>
                              <th className="w-28 px-2 py-2.5 font-semibold">Unit</th>
                              <th className="w-36 px-2 py-2.5 font-semibold">Price</th>
                              <th className="w-28 px-2 py-2.5 font-semibold">
                                <span className="sr-only">Actions</span>
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {card.rows.map((item) => {
                              const on = selected.has(item.id);
                              const open = openId === item.id;
                              return (
                                <tr
                                  key={item.id}
                                  tabIndex={0}
                                  onClick={(event) => {
                                    if (isControl(event.target)) return;
                                    setFocusId(null);
                                    setOpenId(item.id);
                                  }}
                                  onKeyDown={(event) => {
                                    if (event.key !== "Enter" || event.target !== event.currentTarget) return;
                                    event.preventDefault();
                                    setFocusId(null);
                                    setOpenId(item.id);
                                  }}
                                  className={`group cursor-pointer border-t border-line outline-none transition-colors focus-visible:bg-accent-soft/50 ${on || open ? "bg-accent-soft/40" : "hover:bg-raised/60"}`}
                                >
                                  <td className="px-4 py-1.5">
                                    <RowCheck checked={on} label={`Select ${item.name}`} onChange={(checked) => toggleCard([item.id], checked)} />
                                  </td>
                                  <td className="overflow-hidden px-2 py-1.5">
                                    <div className="flex min-w-0 items-center gap-2">
                                      <span className="min-w-0 truncate" title={item.name}>
                                        <Highlight text={item.name} query={query} />
                                      </span>
                                      {item.priceCents === 0 ? (
                                        <span className="shrink-0 rounded-full bg-warn-soft px-1.5 py-px text-[10px] font-semibold text-warn">No price</span>
                                      ) : null}
                                    </div>
                                  </td>
                                  <td className="truncate px-2 py-1.5 text-muted" title={perUnit(item.unit)}>
                                    {perUnit(item.unit)}
                                  </td>
                                  <td className="px-2 py-1.5" onClick={(event) => event.stopPropagation()}>
                                    <div className="w-32">
                                      <Num
                                        label={`Price of ${item.name}`}
                                        hideLabel
                                        compact
                                        prefix="$"
                                        step={1}
                                        value={item.priceCents / 100}
                                        onCommit={(dollars) => changeItem(item.id, { priceCents: dollarsToCents(dollars) })}
                                      />
                                    </div>
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <div className={`flex items-center justify-end gap-0.5 ${open ? "" : "pointer-events-none opacity-0 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100"}`}>
                                      <button
                                        type="button"
                                        aria-label="Duplicate"
                                        title="Duplicate"
                                        onClick={() => duplicate(item)}
                                        className="flex h-7 w-7 items-center justify-center rounded-lg text-subtle hover:bg-panel hover:text-ink"
                                      >
                                        <Copy size={14} strokeWidth={2.25} aria-hidden="true" />
                                      </button>
                                      <button
                                        type="button"
                                        aria-label="Delete"
                                        title="Delete"
                                        onClick={() => remove([item.id])}
                                        className="flex h-7 w-7 items-center justify-center rounded-lg text-subtle hover:bg-danger-soft hover:text-danger"
                                      >
                                        <Trash2 size={14} strokeWidth={2.25} aria-hidden="true" />
                                      </button>
                                      <button
                                        type="button"
                                        aria-label="Open"
                                        title="Open"
                                        onClick={() => {
                                          setFocusId(null);
                                          setOpenId(item.id);
                                        }}
                                        className="flex h-7 w-7 items-center justify-center rounded-lg text-subtle hover:bg-panel hover:text-ink"
                                      >
                                        <ChevronRight size={14} strokeWidth={2.25} aria-hidden="true" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
        <div className="w-48">
          <SelectField
            compact
            aria-label="Move to group"
            value=""
            onChange={(event) => {
              if (isQuoteGroup(event.target.value)) moveSelected(event.target.value);
            }}
          >
            <option value="" disabled>
              Move to group
            </option>
            {QUOTE_GROUPS.map((id) => (
              <option key={id} value={id}>
                {QUOTE_GROUP_LABEL[id]}
              </option>
            ))}
          </SelectField>
        </div>
        <AdjustPrice onApply={adjustSelected} />
        <button type="button" className={bulkDangerButton} onClick={() => remove(selected)}>
          Delete
        </button>
      </BulkBar>

      {openItem ? (
        <ItemDrawer
          item={openItem}
          autoFocusName={focusId === openItem.id}
          onClose={() => setOpenId(null)}
          onChange={(patch) => changeItem(openItem.id, patch)}
          onDuplicate={() => duplicate(openItem)}
          onDelete={() => remove([openItem.id])}
        />
      ) : null}
    </>
  );
}
