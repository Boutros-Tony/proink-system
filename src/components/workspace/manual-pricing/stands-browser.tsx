"use client";

import {
  ArrowRight,
  Check,
  Clock,
  FileText,
  Layers,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { formatMaterialLabel } from "@/components/workspace/manual-pricing/material-thickness-picker";
import { activeWizardStepsForItem, type ManualQuoteConfig } from "@/lib/manual-pricing/schema";
import type { SavedManualStand } from "@/lib/studio/cloud";
import { formatPrice } from "@/lib/studio/permissions";
import { useCanReadPrices } from "@/lib/studio/use-access";
import type { PriceBook } from "@/lib/systems/materials";

type FilterKind = "all" | "ready" | "in_progress";
type SortKind = "updated" | "name" | "price_desc";

function formatRelativeDate(iso: string): string {
  if (!iso) return "Just now";
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay === 1) return "Yesterday";
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function clientInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "—";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
}

function standCompletion(manual: ManualQuoteConfig) {
  const primary = manual.items[0];
  if (!primary) return { done: 0, total: 8, isReady: false, pct: 0 };
  const steps = activeWizardStepsForItem(primary);
  const doneCount = steps.filter((s) =>
    s === "delivery_labor" ? manual.deliveryConfirmed : primary.answeredSteps.includes(s),
  ).length;
  const allItemsDone =
    manual.deliveryConfirmed &&
    manual.items.every((item) => {
      const itemSteps = activeWizardStepsForItem(item).filter((s) => s !== "delivery_labor");
      return itemSteps.every((s) => item.answeredSteps.includes(s));
    });
  return {
    done: doneCount,
    total: steps.length,
    isReady: allItemsDone,
    pct: Math.round((doneCount / Math.max(1, steps.length)) * 100),
  };
}

export function StandsBrowser({
  stands,
  loading,
  activeProjectId,
  searchQuery,
  priceBook,
  onClearSearch,
  onNewStand,
  onOpenStand,
  onOpenStandQuote,
  onDeleteStand,
}: {
  stands: SavedManualStand[];
  loading: boolean;
  activeProjectId: string | null;
  searchQuery: string;
  priceBook: PriceBook;
  onClearSearch: () => void;
  onNewStand: () => void;
  onOpenStand: (stand: SavedManualStand) => void;
  onOpenStandQuote: (stand: SavedManualStand) => void;
  onDeleteStand: (stand: SavedManualStand) => Promise<void>;
}) {
  const canReadPrices = useCanReadPrices();
  const [filter, setFilter] = useState<FilterKind>("all");
  const [sort, setSort] = useState<SortKind>("updated");
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const enriched = useMemo(
    () =>
      stands.map((stand) => {
        const primary = stand.manual.items[0];
        const comp = standCompletion(stand.manual);
        const itemCount = stand.manual.items.length;
        const matLabel =
          primary && primary.includeBody
            ? formatMaterialLabel(primary.bodyMaterial, primary.bodyThicknessMm, primary.bodyMaterialId, priceBook)
            : "Custom build";
        const sizeLabel = primary ? `${primary.widthCm} × ${primary.depthCm} × ${primary.heightCm} cm` : "";
        const summaryLine =
          comp.done === 0
            ? "Draft quote"
            : `${sizeLabel} · ${matLabel}`;
        const searchable = [
          stand.title,
          stand.clientName,
          ...stand.manual.items.map((i) => i.name),
          sizeLabel,
          matLabel,
          stand.manual.deliveryZone === "beirut" ? "beirut" : stand.manual.deliveryCity,
        ]
          .join(" ")
          .toLowerCase();
        return { stand, comp, itemCount, summaryLine, searchable };
      }),
    [stands, priceBook],
  );

  const readyCount = useMemo(() => enriched.filter((e) => e.comp.isReady).length, [enriched]);
  const inProgressCount = enriched.length - readyCount;

  const visible = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = enriched.filter((entry) => {
      if (filter === "ready" && !entry.comp.isReady) return false;
      if (filter === "in_progress" && entry.comp.isReady) return false;
      if (!q) return true;
      return q.split(/\s+/).every((word) => entry.searchable.includes(word));
    });
    if (sort === "name") {
      return [...filtered].sort((a, b) => a.stand.title.localeCompare(b.stand.title));
    }
    if (sort === "price_desc") {
      return [...filtered].sort((a, b) => (b.stand.totalCents ?? 0) - (a.stand.totalCents ?? 0));
    }
    return [...filtered].sort((a, b) => (b.stand.updatedAt || "").localeCompare(a.stand.updatedAt || ""));
  }, [enriched, filter, sort, searchQuery]);

  async function handleDelete(stand: SavedManualStand) {
    if (!window.confirm(`Delete "${stand.title}"? This removes the quote permanently.`)) return;
    setDeletingId(stand.projectId);
    try {
      await onDeleteStand(stand);
    } finally {
      setDeletingId(null);
    }
  }

  const colSpanAll = canReadPrices ? 7 : 6;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8 sm:py-8">
      <div className="mx-auto w-full max-w-6xl space-y-5">
        {/* Clean Toolbar: Quotes Created + Status Filter Tabs + Sort */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-lg font-semibold tracking-tight text-ink">
              Quotes Created
              <span className="ml-2 inline-flex items-center justify-center rounded-full bg-accent-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-brand-navy">
                {enriched.length}
              </span>
            </h1>

            <div className="inline-flex items-center gap-0.5 rounded-xl border border-line bg-panel p-0.5 shadow-soft">
              {(
                [
                  { id: "all", label: "All", count: enriched.length, activeCls: "bg-accent-soft text-brand-navy" },
                  { id: "ready", label: "Ready", count: readyCount, activeCls: "bg-success-soft text-success" },
                  { id: "in_progress", label: "In progress", count: inProgressCount, activeCls: "bg-warn-soft text-warn" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                    filter === tab.id ? tab.activeCls : "text-muted hover:bg-raised hover:text-ink"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className="font-mono text-[10.5px] opacity-80">{tab.count}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              aria-label="Sort quotes"
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKind)}
              className="rounded-xl border border-line bg-panel px-3 py-1.5 text-xs font-medium text-ink shadow-soft outline-none hover:border-line-strong focus:border-accent"
            >
              <option value="updated">Last edited</option>
              <option value="name">Name A–Z</option>
              {canReadPrices ? <option value="price_desc">Highest price</option> : null}
            </select>
          </div>
        </div>

        {/* Loading skeleton */}
        {loading && stands.length === 0 ? (
          <div className="overflow-hidden rounded-2xl border border-line bg-panel shadow-float">
            <div className="divide-y divide-line">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="flex items-center justify-between gap-4 px-5 py-4">
                  <div className="space-y-2">
                    <div className="h-4 w-48 animate-pulse rounded bg-raised" />
                    <div className="h-3 w-32 animate-pulse rounded bg-raised/70" />
                  </div>
                  <div className="h-4 w-24 animate-pulse rounded bg-raised" />
                  <div className="h-5 w-16 animate-pulse rounded-full bg-raised" />
                </div>
              ))}
            </div>
          </div>
        ) : visible.length === 0 ? (
          /* Empty State */
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-accent-line bg-panel/90 px-6 py-16 text-center shadow-soft">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-accent-line bg-accent-soft text-accent">
              {searchQuery.trim() ? <Search size={20} aria-hidden="true" /> : <Layers size={20} aria-hidden="true" />}
            </span>
            <h2 className="mt-4 text-base font-semibold text-ink">
              {searchQuery.trim()
                ? `No quotes matching "${searchQuery.trim()}"`
                : filter !== "all"
                  ? `No ${filter === "ready" ? "completed" : "in-progress"} quotes`
                  : "No quotes yet"}
            </h2>
            <p className="mt-1 max-w-sm text-xs leading-5 text-muted">
              {searchQuery.trim()
                ? "Try searching by quote name, client, dimensions, or material."
                : "Create a custom quote to pick the client and specify one or more items step by step."}
            </p>
            <div className="mt-5 flex items-center gap-2">
              {searchQuery.trim() ? (
                <button type="button" onClick={onClearSearch} className="btn btn-secondary px-4 py-2 text-xs">
                  Clear search
                </button>
              ) : null}
              <button type="button" onClick={onNewStand} className="btn btn-primary px-4 py-2 text-xs shadow-soft">
                <Plus size={14} strokeWidth={2.4} aria-hidden="true" />
                <span>Create New Quote</span>
              </button>
            </div>
          </div>
        ) : (
          /* CLEAN, WIDE, READABLE QUOTES TABLE */
          <div className="overflow-hidden rounded-2xl border border-line bg-panel shadow-float">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-line bg-raised/65 text-[11px] font-semibold tracking-wide text-muted uppercase">
                    <th className="py-3 pr-4 pl-5">Quote</th>
                    <th className="px-4 py-3">Client</th>
                    <th className="px-4 py-3">Items</th>
                    {canReadPrices ? <th className="px-4 py-3 text-right">Price</th> : null}
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Edited</th>
                    <th className="py-3 pr-5 pl-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {/* First Row: Create New Quote */}
                  <tr
                    onClick={onNewStand}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onNewStand();
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    className="group cursor-pointer bg-accent-soft/35 transition-colors hover:bg-accent-soft/75"
                  >
                    <td colSpan={colSpanAll} className="px-5 py-3.5">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white shadow-soft transition-transform group-hover:scale-105 group-hover:bg-accent">
                            <Plus size={16} strokeWidth={2.5} aria-hidden="true" />
                          </span>
                          <div>
                            <p className="text-sm font-semibold text-brand-navy group-hover:text-accent">
                              Create New Quote
                            </p>
                            <p className="text-xs text-muted">Start a new custom quote</p>
                          </div>
                        </div>
                        <ArrowRight
                          size={15}
                          className="text-accent transition-transform group-hover:translate-x-0.5"
                          aria-hidden="true"
                        />
                      </div>
                    </td>
                  </tr>

                  {/* Saved Quotes Rows */}
                  {visible.map(({ stand, comp, itemCount, summaryLine }) => {
                    const isActive = stand.projectId === activeProjectId;
                    const isDeleting = deletingId === stand.projectId;
                    return (
                      <tr
                        key={stand.projectId}
                        onClick={() => onOpenStand(stand)}
                        className={`group cursor-pointer transition-colors hover:bg-raised/55 ${
                          isActive ? "bg-accent-soft/25" : ""
                        } ${isDeleting ? "opacity-50" : ""}`}
                      >
                        {/* Quote Title + Compact 1-Line Spec */}
                        <td className="max-w-[290px] py-3.5 pr-4 pl-5">
                          <p className="truncate text-sm font-semibold text-ink group-hover:text-brand-navy">
                            {stand.title}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-muted">{summaryLine}</p>
                        </td>

                        {/* Client */}
                        <td className="max-w-[190px] px-4 py-3.5">
                          {stand.clientName ? (
                            <div className="inline-flex max-w-full items-center gap-2">
                              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-accent-line/70 bg-accent-soft text-[10px] font-bold text-brand-navy">
                                {clientInitials(stand.clientName)}
                              </span>
                              <span className="truncate text-xs font-semibold text-ink">{stand.clientName}</span>
                            </div>
                          ) : (
                            <span className="text-xs text-subtle">No client</span>
                          )}
                        </td>

                        {/* Items Count */}
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <span className="inline-flex items-center rounded-lg border border-line bg-bg px-2 py-0.5 text-xs font-medium text-muted">
                            {itemCount} {itemCount === 1 ? "item" : "items"}
                          </span>
                        </td>

                        {/* Price */}
                        {canReadPrices ? (
                          <td className="px-4 py-3.5 text-right whitespace-nowrap">
                            {stand.totalCents !== null && stand.totalCents > 0 ? (
                              <span className="font-mono text-sm font-bold text-brand-navy tabular-nums">
                                {formatPrice(stand.totalCents, true)}
                              </span>
                            ) : (
                              <span className="font-mono text-xs text-subtle">—</span>
                            )}
                          </td>
                        ) : null}

                        {/* Status */}
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          {comp.isReady ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-success/25 bg-success-soft px-2.5 py-0.5 text-[11px] font-semibold text-success">
                              <Check size={11} strokeWidth={2.8} aria-hidden="true" />
                              Ready
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-warn/25 bg-warn-soft px-2.5 py-0.5 text-[11px] font-semibold text-warn">
                              In progress · {comp.done}/{comp.total}
                            </span>
                          )}
                        </td>

                        {/* Edited */}
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 text-xs text-muted">
                            <Clock size={11.5} className="text-subtle" aria-hidden="true" />
                            {formatRelativeDate(stand.updatedAt)}
                          </span>
                        </td>

                        {/* Actions */}
                        <td
                          className="py-3.5 pr-5 pl-4 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => onOpenStandQuote(stand)}
                              title="Open Quotation & Download PDF"
                              className="inline-flex items-center gap-1.5 rounded-lg border border-accent-line/80 bg-accent-soft/60 px-2.5 py-1.5 text-xs font-semibold text-brand-navy transition-colors hover:bg-accent hover:text-on-accent"
                            >
                              <FileText size={13} aria-hidden="true" />
                              <span>Quotation</span>
                            </button>
                            <button
                              type="button"
                              title="Delete quote"
                              disabled={isDeleting}
                              onClick={() => void handleDelete(stand)}
                              className="flex h-7.5 w-7.5 items-center justify-center rounded-lg border border-line bg-bg text-muted transition-colors hover:border-danger/30 hover:bg-danger-soft hover:text-danger disabled:opacity-40"
                            >
                              <Trash2 size={13} aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
