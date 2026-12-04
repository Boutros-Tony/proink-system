"use client";

import { RotateCcw, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { getPriceBook, getServerPriceBook, resetPriceBook, subscribePriceBook } from "@/lib/studio/price-book";
import { systemPriceItems } from "@/lib/systems/materials";
import { BoardsTab } from "./price-book/boards-tab";
import type { Notify } from "./price-book/controls";
import { DesignSummary } from "./price-book/design-summary";
import { ItemsTab } from "./price-book/items-tab";
import { RulesTab } from "./price-book/rules-tab";
import { itemMatches, materialMatches, systemMatches, type TabId } from "./price-book/search";
import { SystemTab } from "./price-book/system-tab";

const SYSTEM_ITEMS = systemPriceItems();

const TABS: { id: TabId; label: string }[] = [
  { id: "boards", label: "Boards and sheets" },
  { id: "items", label: "Items" },
  { id: "system", label: "Stand system" },
  { id: "rules", label: "Finishing rules" },
];

function tabFromHash(): TabId {
  if (typeof window === "undefined") return "boards";
  const hash = window.location.hash.slice(1);
  return TABS.some((tab) => tab.id === hash) ? (hash as TabId) : "boards";
}

type Toast = { id: number; message: string; undo?: () => void };

export function MaterialsSettings({ embedded = false }: { embedded?: boolean }) {
  const book = useSyncExternalStore(subscribePriceBook, getPriceBook, getServerPriceBook);
  const [tab, setTab] = useState<TabId>(() => (embedded ? "boards" : tabFromHash()));
  const [query, setQuery] = useState("");
  const [toast, setToast] = useState<Toast | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const search = useRef<HTMLInputElement>(null);

  function selectTab(next: TabId) {
    setTab(next);
    if (!embedded) window.history.replaceState(null, "", `#${next}`);
  }

  const notify = useCallback<Notify>((message, undo) => setToast({ id: Date.now(), message, undo }), []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast((current) => (current?.id === toast.id ? null : current)), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.closest("input, textarea, select, [contenteditable=true]");
      const hitSlash = event.key === "/" && !typing;
      const hitCmdK = !embedded && event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey);
      if (hitSlash || hitCmdK) {
        event.preventDefault();
        search.current?.focus();
        search.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [embedded]);

  const counts = useMemo<Record<TabId, number | null>>(
    () => ({
      boards: book.materials.filter((material) => materialMatches(material, query)).length,
      items: book.items.filter((item) => itemMatches(item, query)).length,
      system: SYSTEM_ITEMS.filter((item) => systemMatches(item, query)).length,
      rules: null,
    }),
    [book, query],
  );

  const searching = query.trim().length > 0;
  const elsewhere = searching && tab !== "rules" && counts[tab] === 0 ? TABS.filter((other) => other.id !== tab && (counts[other.id] ?? 0) > 0) : [];

  return (
    <div className="min-h-full">
      <div className="sticky top-0 z-20 border-b border-line bg-bg/95 backdrop-blur">
        <div className={embedded ? "px-5 pt-3" : "mx-auto max-w-6xl px-8 pt-7"}>
          {!embedded ? (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-2xl font-semibold tracking-tight">Price book</h2>
                <p className="mt-1 text-xs text-muted">What you pay for what you build with. Every cost and quotation in the studio uses these prices.</p>
              </div>
              <DesignSummary />
            </div>
          ) : null}

          <div className={`${embedded ? "" : "mt-5"} flex flex-wrap items-end gap-x-4 gap-y-2.5`}>
            <div role="tablist" aria-label="Price book sections" className="-mb-px flex gap-1">
              {TABS.map(({ id, label }) => {
                const active = tab === id;
                const count = counts[id];
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => selectTab(id)}
                    className={`flex items-center gap-2 border-b-2 px-3 pt-1 pb-3 text-[13px] font-semibold transition-colors ${active ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}
                  >
                    {label}
                    {count !== null ? (
                      <span className={`rounded-full px-1.5 py-px font-mono text-[10px] ${active ? "bg-accent-soft text-accent" : searching && count > 0 ? "bg-accent-soft/60 text-accent" : "bg-raised text-subtle"}`}>{count}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            <label className="relative mb-2.5 ml-auto block w-full max-w-xs">
              <span className="sr-only">Search the price book</span>
              <Search size={14} strokeWidth={2} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-subtle" />
              <input
                ref={search}
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && query) {
                    event.stopPropagation();
                    setQuery("");
                    event.currentTarget.blur();
                  }
                }}
                placeholder="Search boards, items, sizes…"
                className="field py-2 pr-14 pl-8 text-[13px] [&::-webkit-search-cancel-button]:hidden"
              />
              {query ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setQuery("");
                    search.current?.focus();
                  }}
                  className="absolute top-1/2 right-2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-subtle hover:bg-raised hover:text-ink"
                >
                  <X size={13} strokeWidth={2.25} aria-hidden="true" />
                </button>
              ) : (
                <kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded border border-line px-1.5 font-mono text-[10px] text-subtle">/</kbd>
              )}
            </label>
          </div>
        </div>
      </div>

      <div className={embedded ? "px-5 pt-5 pb-8" : "mx-auto max-w-6xl px-8 pt-6 pb-20"}>
        {elsewhere.length > 0 ? (
          <p className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-accent-line bg-accent-soft/50 px-4 py-2.5 text-xs text-ink">
            Nothing here matches “{query.trim()}”. Found in
            {elsewhere.map((other) => (
              <button key={other.id} type="button" onClick={() => selectTab(other.id)} className="rounded-md bg-panel px-2 py-0.5 font-semibold text-accent shadow-soft hover:bg-accent-soft">
                {other.label} · {counts[other.id]}
              </button>
            ))}
          </p>
        ) : null}

        <div role="tabpanel" aria-label={TABS.find((item) => item.id === tab)?.label}>
          {tab === "boards" ? <BoardsTab query={query} notify={notify} /> : null}
          {tab === "items" ? <ItemsTab query={query} notify={notify} /> : null}
          {tab === "system" ? <SystemTab query={query} notify={notify} /> : null}
          {tab === "rules" ? <RulesTab query={query} notify={notify} /> : null}
        </div>

        <footer className="mt-14 flex items-center justify-between gap-4 border-t border-line pt-6">
          <p className="max-w-sm text-xs leading-5 text-muted">Prices are used straight away in the studio, the quotation, and the manufacturing package.</p>
          {confirmReset ? (
            <div className="flex items-center gap-2">
              <button type="button" className="btn btn-secondary px-3 py-2 text-xs" onClick={() => setConfirmReset(false)}>
                Keep my prices
              </button>
              <button
                type="button"
                className="btn border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger hover:bg-danger/10"
                onClick={() => {
                  resetPriceBook();
                  setConfirmReset(false);
                }}
              >
                Reset everything
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-ghost px-3 py-2 text-xs" onClick={() => setConfirmReset(true)}>
              <RotateCcw size={13} strokeWidth={2.25} aria-hidden="true" />
              Reset to starting prices
            </button>
          )}
        </footer>
      </div>

      {toast ? (
        <div role="status" className="animate-pop fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-line bg-ink px-4 py-2.5 text-[13px] text-bg shadow-float">
          <span>{toast.message}</span>
          {toast.undo ? (
            <button
              type="button"
              onClick={() => {
                toast.undo?.();
                setToast(null);
              }}
              className="rounded-md px-2 py-0.5 font-semibold text-accent-soft underline-offset-2 hover:underline"
            >
              Undo
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
