"use client";

import { Undo2 } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { formatCents } from "@/lib/format";
import { getPriceBook, getServerPriceBook, setPriceBook, subscribePriceBook } from "@/lib/studio/price-book";
import type { CatalogItem } from "@/lib/systems/catalog";
import { systemPriceItems } from "@/lib/systems/materials";
import { EmptyState, Highlight, Num, type TabProps } from "./controls";
import { systemMatches } from "./search";

const SYSTEM_ITEMS = systemPriceItems();
const MAX_CENTS = 100_000_000;

function dollarsToCents(dollars: number) {
  if (!Number.isFinite(dollars)) return 0;
  const cents = Math.round((dollars + Number.EPSILON) * 100);
  return Math.min(MAX_CENTS, Math.max(0, cents));
}

function perUnit(unit: string) {
  return `per ${unit === "m2" ? "m²" : unit}`;
}

function capitalize(value: string) {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

/** Cents saved for this SKU, when the shop price differs from the starting price. */
function overrideCents(catalog: Record<string, number>, item: CatalogItem) {
  const saved = catalog[item.sku];
  return saved !== undefined && saved !== item.unitCostCents ? saved : null;
}

export function SystemTab({ query, notify }: TabProps) {
  const book = useSyncExternalStore(subscribePriceBook, getPriceBook, getServerPriceBook);
  const [editedOnly, setEditedOnly] = useState(false);
  const edited = SYSTEM_ITEMS.filter((item) => overrideCents(book.catalog, item) !== null);
  const onlyEdited = editedOnly && edited.length > 0;
  const rows = SYSTEM_ITEMS.filter((item) => systemMatches(item, query) && (!onlyEdited || overrideCents(book.catalog, item) !== null));
  const trimmedQuery = query.trim();
  if (editedOnly && edited.length === 0) setEditedOnly(false);

  function setOwnPrice(item: CatalogItem, dollars: number) {
    const cents = dollarsToCents(dollars);
    const current = getPriceBook();
    const prev = current.catalog[item.sku];
    const next = cents === item.unitCostCents ? undefined : cents;
    if (prev === next) return;
    const catalog = { ...current.catalog };
    // Matching the starting price removes the override instead of storing a copy.
    if (next === undefined) delete catalog[item.sku];
    else catalog[item.sku] = next;
    setPriceBook({ ...current, catalog });
  }

  function restoreStarting(item: CatalogItem) {
    const current = getPriceBook();
    const prev = current.catalog[item.sku];
    if (prev === undefined) return;
    const catalog = { ...current.catalog };
    delete catalog[item.sku];
    setPriceBook({ ...current, catalog });
    notify(`Using the starting price for ${item.name}`, () => {
      const latest = getPriceBook();
      setPriceBook({ ...latest, catalog: { ...latest.catalog, [item.sku]: prev } });
    });
  }

  function restoreAllStarting() {
    const current = getPriceBook();
    const previous = { ...current.catalog };
    if (Object.keys(previous).length === 0) return;
    setPriceBook({ ...current, catalog: {} });
    setEditedOnly(false);
    notify("Using the starting prices", () => {
      const latest = getPriceBook();
      setPriceBook({ ...latest, catalog: { ...previous } });
    });
  }

  return (
    <div>
      <p className="text-[13px] leading-5 text-muted">
        Frame, panels, print, flooring, lighting, and labor for modular booths. Quantities come from the design. You only set the price.
      </p>

      {edited.length > 0 ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={editedOnly}
            onClick={() => setEditedOnly((on) => !on)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${editedOnly ? "border-accent-line bg-accent-soft text-accent" : "border-line bg-panel text-ink hover:bg-raised"}`}
          >
            Edited only
            <span className="font-mono text-[11px]">{edited.length}</span>
          </button>
          <button type="button" className="btn btn-ghost ml-auto px-3 py-2 text-xs" onClick={restoreAllStarting}>
            Use all starting prices
          </button>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <div className="mt-4">
          <EmptyState
            title="No stand items match"
            detail={trimmedQuery ? `Nothing matches “${trimmedQuery}”. Try a different search.` : editedOnly ? "No stand prices have been edited." : undefined}
          />
        </div>
      ) : (
        <section aria-label="Stand system prices" className="mt-4 overflow-hidden rounded-2xl border border-line bg-panel shadow-soft">
          <table className="w-full table-fixed text-left text-[13px]">
            <caption className="sr-only">Stand system prices</caption>
            <thead className="eyebrow text-left">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Name</th>
                <th className="w-28 px-3 py-2.5 font-semibold">Category</th>
                <th className="w-28 px-3 py-2.5 font-semibold">Unit</th>
                <th className="w-32 px-3 py-2.5 text-right font-semibold">Starting price</th>
                <th className="w-72 px-4 py-2.5 text-right font-semibold">Your price</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => {
                const saved = overrideCents(book.catalog, item);
                const yours = saved ?? item.unitCostCents;
                return (
                  <tr key={item.sku} className="border-t border-line transition-colors hover:bg-raised/60">
                    <td className="overflow-hidden px-4 py-2">
                      <div className="truncate font-medium">
                        <Highlight text={item.name} query={query} />
                      </div>
                      <div className="truncate font-mono text-[11px] text-subtle">{item.sku}</div>
                    </td>
                    <td className="px-3 py-2 text-muted">{capitalize(item.category)}</td>
                    <td className="truncate px-3 py-2 text-muted">{perUnit(item.unit)}</td>
                    <td className="px-3 py-2 text-right font-mono text-xs whitespace-nowrap text-muted">{formatCents(item.unitCostCents)}</td>
                    <td className="px-4 py-1.5">
                      <div className="flex items-center justify-end gap-2">
                        <div className="w-32 shrink-0">
                          <Num
                            label={`Your price for ${item.name}`}
                            hideLabel
                            compact
                            prefix="$"
                            value={yours / 100}
                            onCommit={(dollars) => setOwnPrice(item, dollars)}
                          />
                        </div>
                        <div className="flex w-[6.5rem] shrink-0 items-center justify-end gap-1">
                          {saved !== null ? (
                            <>
                              <span className="rounded-full bg-accent-soft px-1.5 py-px text-[10px] font-semibold text-accent">Edited</span>
                              <button
                                type="button"
                                aria-label="Use the starting price"
                                title="Use the starting price"
                                onClick={() => restoreStarting(item)}
                                className="flex h-7 w-7 items-center justify-center rounded-lg text-subtle hover:bg-accent-soft hover:text-accent"
                              >
                                <Undo2 size={14} strokeWidth={2.25} aria-hidden="true" />
                              </button>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
