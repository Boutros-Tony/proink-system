"use client";

import {
  ArrowRight,
  Box,
  Calculator,
  Check,
  CheckCircle2,
  FileText,
  Frame,
  LayoutGrid,
  Minus,
  Paintbrush,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Store,
  Tent,
  Trash2,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CustomPiecesEditor } from "@/components/workspace/manual-pricing/custom-pieces-editor";
import { ItemSections } from "@/components/workspace/manual-pricing/item-sections";
import {
  compileManualQuote,
  generatedPiecesForItem,
} from "@/lib/manual-pricing/compile";
import {
  createManualItem,
  createManualQuote,
  STAND_PRESETS,
} from "@/lib/manual-pricing/presets";
import {
  ALL_CHECKLIST_STEPS,
  CHECKLIST_STEP_LABEL,
  ITEM_CHECKLIST_STEPS,
  checklistProgress,
  readManualConfig,
  type ChecklistStepId,
  type ManualItemConfig,
  type ManualQuoteConfig,
  type StandPresetId,
} from "@/lib/manual-pricing/schema";
import { replaceCutExtras, replaceManualExtras, type Costing } from "@/lib/systems/costing";
import type { PriceBook } from "@/lib/systems/materials";
import type { DesignDocument } from "@/lib/systems/modular/schema";
import { sectionCode } from "@/lib/systems/sections";

const PRESET_ICON: Record<StandPresetId, LucideIcon> = {
  display_stand: Store,
  hook_stand: LayoutGrid,
  dressing: Paintbrush,
  counter: Box,
  signage: Sparkles,
  booth: Tent,
  custom: SlidersHorizontal,
};

const SHORT_STEP_LABEL: Record<ChecklistStepId, string> = {
  basics: "Size",
  sides: "Sides",
  back: "Back",
  header: "Header",
  shelves: "Shelves",
  hooks: "Hooks",
  base_storage: "Base & Rail",
  lighting_extras: "Extras",
  delivery_labor: "Delivery",
};

function scrollStepIntoView(stepId: ChecklistStepId) {
  requestAnimationFrame(() => {
    const el = window.document.getElementById(`manual-step-${stepId}`);
    el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
}

export function ManualPricingPanel({
  document,
  costing,
  priceBook,
  onCommit,
  onStartPricing,
  onOpenQuote,
}: {
  document: DesignDocument;
  costing: Costing;
  priceBook: PriceBook;
  onCommit: (nextDocument: DesignDocument, nextCosting: Costing) => void;
  onStartPricing: (title: string) => void;
  onOpenQuote?: () => void;
}) {
  const config = useMemo(() => readManualConfig(costing.manual), [costing.manual]);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [addingItem, setAddingItem] = useState(false);
  const [openStep, setOpenStep] = useState<ChecklistStepId | null>("basics");

  const activeItem = useMemo(() => {
    if (!config || config.items.length === 0) return null;
    return config.items.find((item) => item.id === selectedItemId) ?? config.items[0];
  }, [config, selectedItemId]);

  const preview = useMemo(() => {
    if (!config) return null;
    return compileManualQuote(config, priceBook, document, costing);
  }, [config, priceBook, document, costing]);

  // Backfill detailed quotation specs for older manual quotes opened without specs
  useEffect(() => {
    if (!preview) return;
    const hasSpecsNow = costing.sections.some((section) => section.specs.length > 0);
    const previewHasSpecs = preview.costing.sections.some((section) => section.specs.length > 0);
    if (!hasSpecsNow && previewHasSpecs) {
      onCommit(preview.document, preview.costing);
    }
  }, [costing.sections, onCommit, preview]);

  const generatedPieces = useMemo(
    () => (activeItem ? generatedPiecesForItem(activeItem) : []),
    [activeItem],
  );

  const progress = useMemo(
    () => (config && activeItem ? checklistProgress(config, activeItem) : null),
    [config, activeItem],
  );

  const firstPendingOtherItem = useMemo(() => {
    if (!config || !activeItem) return null;
    return (
      config.items.find(
        (item) =>
          item.id !== activeItem.id &&
          ITEM_CHECKLIST_STEPS.some((step) => !item.answeredSteps.includes(step)),
      ) ?? null
    );
  }, [config, activeItem]);

  function applyConfig(nextConfig: ManualQuoteConfig, startTitle?: string) {
    const compiled = compileManualQuote(nextConfig, priceBook, document, costing);
    onCommit(compiled.document, compiled.costing);
    if (startTitle) onStartPricing(startTitle);
  }

  function startWithPreset(preset: StandPresetId) {
    const fresh = createManualQuote(preset);
    setSelectedItemId(fresh.items[0].id);
    setAddingItem(false);
    setOpenStep("basics");
    applyConfig(fresh, fresh.items[0].name);
  }

  function addAnotherItem(preset: StandPresetId) {
    if (!config) return;
    const added = createManualItem(preset);
    const next: ManualQuoteConfig = { ...config, items: [...config.items, added] };
    setSelectedItemId(added.id);
    setAddingItem(false);
    setOpenStep("basics");
    applyConfig(next);
  }

  function updateActiveItem(patch: Partial<ManualItemConfig>) {
    if (!config || !activeItem) return;
    const next: ManualQuoteConfig = {
      ...config,
      items: config.items.map((item) => (item.id === activeItem.id ? { ...item, ...patch } : item)),
    };
    applyConfig(next);
  }

  function removeItem(id: string) {
    if (!config || config.items.length <= 1) return;
    const remaining = config.items.filter((item) => item.id !== id);
    setSelectedItemId(remaining[0].id);
    applyConfig({ ...config, items: remaining });
  }

  function updateConfig(patch: Partial<ManualQuoteConfig>) {
    if (!config) return;
    applyConfig({ ...config, ...patch });
  }

  function confirmStep(stepId: ChecklistStepId) {
    if (!config || !activeItem) return;

    const nextConfig: ManualQuoteConfig =
      stepId === "delivery_labor"
        ? { ...config, deliveryConfirmed: true }
        : {
            ...config,
            items: config.items.map((item) => {
              if (item.id !== activeItem.id) return item;
              if (item.answeredSteps.includes(stepId)) return item;
              return { ...item, answeredSteps: [...item.answeredSteps, stepId] };
            }),
          };

    applyConfig(nextConfig);

    // Advance cleanly to the next unanswered step (preferring after current index)
    const updatedItem = nextConfig.items.find((i) => i.id === activeItem.id) ?? activeItem;
    const nextProgress = checklistProgress(nextConfig, updatedItem);
    const currentIndex = ALL_CHECKLIST_STEPS.indexOf(stepId);
    const afterCurrent = nextProgress.steps.slice(currentIndex + 1).find((s) => !s.done);
    const target = afterCurrent?.id ?? nextProgress.nextPending;

    if (target) {
      setOpenStep(target);
      scrollStepIntoView(target);
    } else {
      setOpenStep(null);
    }
  }

  function jumpToStep(stepId: ChecklistStepId) {
    setOpenStep(stepId);
    scrollStepIntoView(stepId);
  }

  function resetManual() {
    if (!window.confirm("Clear the manual builder selections on this job? Any custom items you added in Price will stay.")) return;
    let cleared = replaceCutExtras(costing, []);
    cleared = replaceManualExtras(cleared, []);
    cleared = { ...cleared, manual: undefined };
    setSelectedItemId(null);
    setAddingItem(false);
    setOpenStep("basics");
    onCommit({ ...document, groups: {} }, cleared);
  }

  /* --- Welcome / Start screen -------------------------------------------------------------- */
  if (!config || !activeItem || !preview || !progress) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-bg px-4 py-6 sm:px-6">
        <div className="mx-auto w-full max-w-xl animate-rise">
          <div className="rounded-2xl border border-line bg-panel p-5 shadow-soft sm:p-6">
            <div className="flex items-start gap-3.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <Calculator size={20} strokeWidth={2} aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <h1 className="text-[17px] font-semibold tracking-tight text-ink">Manual stand pricing</h1>
                <p className="mt-1 text-xs leading-5 text-muted">
                  Step-by-step clickable pricing checklist — pick materials, sides, header, 3D letters, printing, shelves, hooks, footrails, lighting, and delivery so nothing is ever missed.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => startWithPreset("display_stand")}
              className="btn btn-primary mt-5 w-full py-3 text-[13.5px] shadow-soft"
            >
              <span>I want to price a stand</span>
              <ArrowRight size={15} strokeWidth={2.3} aria-hidden="true" />
            </button>
          </div>

          <div className="mt-5">
            <p className="eyebrow px-1 pb-2.5">Or pick a stand type directly</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {STAND_PRESETS.map((preset) => {
                const Icon = PRESET_ICON[preset.id];
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => startWithPreset(preset.id)}
                    className="group flex flex-col items-start rounded-xl border border-line bg-panel p-3.5 text-left shadow-soft transition-all hover:-translate-y-px hover:border-accent-line hover:bg-accent-soft/30 hover:shadow-float"
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent transition-colors group-hover:bg-accent group-hover:text-on-accent">
                        <Icon size={15} strokeWidth={2} aria-hidden="true" />
                      </span>
                      <span className="rounded-full bg-raised px-2 py-0.5 font-mono text-[10px] font-medium text-muted">
                        {preset.defaultSizeLabel}
                      </span>
                    </div>
                    <span className="mt-2.5 block text-[13px] font-semibold tracking-tight text-ink">{preset.name}</span>
                    <span className="mt-0.5 block text-[11.5px] leading-4 text-muted">{preset.description}</span>
                    <div className="mt-2.5 flex flex-wrap gap-1">
                      {preset.highlights.map((tag) => (
                        <span key={tag} className="rounded-md bg-raised/90 px-1.5 py-0.5 text-[10px] font-medium text-subtle">
                          {tag}
                        </span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const pct = Math.round((progress.doneCount / progress.totalCount) * 100);
  const remainingSteps = progress.totalCount - progress.doneCount;

  /* --- Active clickable guided builder ----------------------------------------------------- */
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-bg">
      {/* Sticky item switcher + title + qty + checklist progress bar */}
      <div className="shrink-0 space-y-2.5 border-b border-line bg-panel px-3.5 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {config.items.map((item, index) => {
            const active = item.id === activeItem.id;
            const code = sectionCode(index);
            const itemComplete = ITEM_CHECKLIST_STEPS.every((s) => item.answeredSteps.includes(s));
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSelectedItemId(item.id);
                  setAddingItem(false);
                  const nextForItem = checklistProgress(config, item).nextPending;
                  setOpenStep(nextForItem ?? "basics");
                }}
                className={`inline-flex max-w-[185px] items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "border-accent bg-accent-soft text-accent shadow-soft"
                    : "border-line bg-bg text-muted hover:border-line-strong hover:text-ink"
                }`}
              >
                <span className="font-mono text-[10.5px] font-bold">{code}</span>
                <span className="truncate">{item.name}</span>
                {item.quantity > 1 ? <span className="font-mono text-[10px] opacity-80">×{item.quantity}</span> : null}
                <span
                  title={itemComplete ? "All item steps confirmed" : "Pending checklist steps"}
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${itemComplete ? "bg-success" : "bg-warn"}`}
                />
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setAddingItem((open) => !open)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
              addingItem
                ? "border-accent bg-accent text-on-accent"
                : "border-dashed border-line-strong bg-bg text-muted hover:border-accent-line hover:text-accent"
            }`}
          >
            <Plus size={12.5} strokeWidth={2.4} aria-hidden="true" />
            Add item
          </button>
          <button
            type="button"
            onClick={resetManual}
            title="Start over / pick another stand"
            aria-label="Start over"
            className="ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-bg text-muted transition-colors hover:border-line-strong hover:bg-raised hover:text-ink"
          >
            <RotateCcw size={12.5} strokeWidth={2.1} aria-hidden="true" />
          </button>
        </div>

        {/* Add-item quick preset chooser */}
        {addingItem ? (
          <div className="animate-pop rounded-xl border border-accent-line bg-raised/50 p-2.5">
            <p className="mb-2 text-[11px] font-semibold text-ink">Add another item to this quotation</p>
            <div className="flex flex-wrap gap-1.5">
              {STAND_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => addAnotherItem(preset.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs font-medium text-ink shadow-soft transition-colors hover:border-accent-line hover:bg-accent-soft/60 hover:text-accent"
                >
                  <Frame size={12} strokeWidth={2} aria-hidden="true" />
                  {preset.shortLabel}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* Item name + Quantity stepper */}
        <div className="flex items-center gap-2">
          <input
            key={activeItem.id}
            type="text"
            aria-label="Item name"
            defaultValue={activeItem.name}
            maxLength={80}
            onBlur={(event) => {
              const trimmed = event.currentTarget.value.trim();
              if (trimmed && trimmed !== activeItem.name) updateActiveItem({ name: trimmed });
              else event.currentTarget.value = activeItem.name;
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
            className="field min-w-0 flex-1 py-1.5 text-[13px] font-semibold"
          />
          <div className="flex shrink-0 items-center gap-1 rounded-lg border border-line bg-bg px-1.5 py-1" title="Quantity of identical units">
            <span className="px-1 text-[10.5px] font-semibold text-subtle uppercase">Qty</span>
            <button
              type="button"
              disabled={activeItem.quantity <= 1}
              aria-label="Decrease quantity"
              onClick={() => updateActiveItem({ quantity: Math.max(1, activeItem.quantity - 1) })}
              className="flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-ink disabled:opacity-35"
            >
              <Minus size={11.5} strokeWidth={2.4} aria-hidden="true" />
            </button>
            <span className="min-w-[1.75rem] text-center font-mono text-xs font-semibold text-ink tabular-nums">
              {activeItem.quantity}
            </span>
            <button
              type="button"
              disabled={activeItem.quantity >= 500}
              aria-label="Increase quantity"
              onClick={() => updateActiveItem({ quantity: Math.min(500, activeItem.quantity + 1) })}
              className="flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-ink disabled:opacity-35"
            >
              <Plus size={11.5} strokeWidth={2.4} aria-hidden="true" />
            </button>
          </div>
          {config.items.length > 1 ? (
            <button
              type="button"
              onClick={() => removeItem(activeItem.id)}
              aria-label={`Remove ${activeItem.name}`}
              title={`Remove ${activeItem.name}`}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-bg text-subtle transition-colors hover:border-danger/30 hover:bg-danger-soft hover:text-danger"
            >
              <Trash2 size={13.5} strokeWidth={2} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {/* Guided Checklist Progress Bar + Clickable Step Pills */}
        <div className="space-y-1.5 pt-0.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-muted">
              Checklist progress
            </span>
            <span className={`font-mono font-semibold ${progress.doneCount === progress.totalCount ? "text-success" : "text-ink"}`}>
              {progress.doneCount} / {progress.totalCount} confirmed
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-raised">
            <div
              style={{ width: `${pct}%` }}
              className={`h-full rounded-full transition-all duration-300 ${
                progress.doneCount === progress.totalCount ? "bg-success" : "bg-accent"
              }`}
            />
          </div>
          <div className="flex flex-wrap gap-1 pt-0.5">
            {progress.steps.map((step, index) => {
              const isOpen = openStep === step.id;
              return (
                <button
                  key={step.id}
                  type="button"
                  onClick={() => jumpToStep(step.id)}
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium transition-colors ${
                    isOpen
                      ? "border-accent bg-accent text-on-accent"
                      : step.done
                        ? "border-success/30 bg-success-soft/75 text-success hover:bg-success-soft"
                        : "border-line bg-bg text-muted hover:border-line-strong hover:text-ink"
                  }`}
                >
                  {step.done ? (
                    <Check size={9.5} strokeWidth={2.8} aria-hidden="true" />
                  ) : (
                    <span className="font-mono text-[9.5px] opacity-75">{index + 1}</span>
                  )}
                  <span>{SHORT_STEP_LABEL[step.id]}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Scrollable clickable configuration cards */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3.5 space-y-2.5">
        {preview.warnings.length > 0 ? (
          <div className="space-y-1.5">
            {preview.warnings.map((warning) => (
              <p key={warning} className="flex items-start gap-2 rounded-xl border border-warn/30 bg-warn-soft/75 px-3 py-2 text-[11.5px] leading-4 text-warn">
                <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{warning}</span>
              </p>
            ))}
          </div>
        ) : null}

        <ItemSections
          item={activeItem}
          config={config}
          priceBook={priceBook}
          suggestedLabor={preview.suggestedLabor}
          openStep={openStep}
          onOpenStep={setOpenStep}
          onConfirmStep={confirmStep}
          onItemChange={updateActiveItem}
          onConfigChange={updateConfig}
        />

        <CustomPiecesEditor
          item={activeItem}
          generatedPieces={generatedPieces}
          boards={preview.boards}
          sparse={preview.sparse}
          priceBook={priceBook}
          onChange={updateActiveItem}
        />
      </div>

      {/* Sticky Quote Readiness Footer — ensures every step is answered before generating quote */}
      <div className="shrink-0 border-t border-line bg-panel px-3.5 py-2.5">
        {progress.allItemsDone ? (
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex min-w-0 items-center gap-2 text-success">
              <CheckCircle2 size={16} strokeWidth={2.3} className="shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-ink">All steps confirmed</p>
                <p className="truncate text-[10.5px] text-muted">Quote is ready to review &amp; export</p>
              </div>
            </div>
            {onOpenQuote ? (
              <button
                type="button"
                onClick={onOpenQuote}
                className="btn btn-primary shrink-0 px-3.5 py-2 text-xs shadow-soft"
              >
                <FileText size={13.5} strokeWidth={2.2} aria-hidden="true" />
                <span>Open Quotation</span>
                <ArrowRight size={13} strokeWidth={2.3} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        ) : progress.nextPending ? (
          <div className="flex items-center justify-between gap-2.5">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-ink">
                {remainingSteps} {remainingSteps === 1 ? "step" : "steps"} left to confirm
              </p>
              <p className="truncate text-[10.5px] text-muted">
                Confirm every section to unlock final quotation
              </p>
            </div>
            <button
              type="button"
              onClick={() => jumpToStep(progress.nextPending!)}
              className="btn btn-primary shrink-0 px-3 py-2 text-xs shadow-soft"
            >
              <span>Next: {CHECKLIST_STEP_LABEL[progress.nextPending]}</span>
              <ArrowRight size={13} strokeWidth={2.3} aria-hidden="true" />
            </button>
          </div>
        ) : firstPendingOtherItem ? (
          <div className="flex items-center justify-between gap-2.5">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-ink">This item is done</p>
              <p className="truncate text-[10.5px] text-muted">
                Confirm remaining steps on {firstPendingOtherItem.name}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedItemId(firstPendingOtherItem.id);
                const nextStep = checklistProgress(config, firstPendingOtherItem).nextPending;
                setOpenStep(nextStep ?? "basics");
              }}
              className="btn btn-primary shrink-0 px-3 py-2 text-xs shadow-soft"
            >
              <span>Finish {firstPendingOtherItem.name}</span>
              <ArrowRight size={13} strokeWidth={2.3} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
