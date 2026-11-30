"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { getPriceBook, getServerPriceBook, setPriceBook, subscribePriceBook } from "@/lib/studio/price-book";
import { defaultShopRules, type ShopRules } from "@/lib/systems/materials";
import { Num, Segmented, type TabProps } from "./controls";

const EDGE_LABEL: Record<ShopRules["paintedEdges"] | ShopRules["rawEdges"], string> = {
  banding: "Edge banding",
  filler: "Fill and seal",
  none: "Left raw",
};

function roundTo(value: number, decimals: number) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function defaultText(key: keyof ShopRules, defaults: ShopRules) {
  switch (key) {
    case "paintedEdges":
    case "rawEdges":
      return EDGE_LABEL[defaults[key]];
    case "edgeAllowanceMm":
      return `${defaults.edgeAllowanceMm} mm`;
    case "edgeWastePercent":
    case "sprayWastePercent":
      return `${defaults[key]}%`;
    default:
      return String(defaults[key]);
  }
}

function Field({ changed, fallback, onUseDefault, children }: { changed: boolean; fallback: string; onUseDefault: () => void; children: ReactNode }) {
  return (
    <div>
      {children}
      {changed ? (
        <p className="mt-1.5 text-[11px] leading-4 text-muted">
          Default: {fallback}{" "}
          <button type="button" onClick={onUseDefault} className="font-medium whitespace-nowrap text-accent underline-offset-2 hover:underline">
            Use default
          </button>
        </p>
      ) : null}
    </div>
  );
}

export function RulesTab({ notify }: TabProps) {
  const book = useSyncExternalStore(subscribePriceBook, getPriceBook, getServerPriceBook);
  const rules = book.rules;
  const defaults = defaultShopRules();
  const keys = Object.keys(defaults) as (keyof ShopRules)[];
  const atDefaults = keys.every((key) => rules[key] === defaults[key]);

  function save(changes: Partial<ShopRules>) {
    setPriceBook({ ...book, rules: { ...book.rules, ...changes } });
  }

  function resetToDefaults() {
    if (atDefaults) return;
    const previous = { ...book.rules };
    setPriceBook({ ...book, rules: defaultShopRules() });
    notify("Finishing rules reset to defaults", () => {
      setPriceBook({ ...getPriceBook(), rules: previous });
    });
  }

  function changed(key: keyof ShopRules) {
    return rules[key] !== defaults[key];
  }

  // One face only. Liters per m² = coats / coverage × (1 + spray loss).
  const loss = 1 + rules.sprayWastePercent / 100;
  const perSquareMeter = rules.coverageM2PerLiter > 0 ? loss / rules.coverageM2PerLiter : 0;
  const primerLiters = rules.primerCoats * perSquareMeter;
  const paintLiters = rules.topCoats * perSquareMeter;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-[13px] text-muted">How the workshop finishes what it builds.</p>
        <button type="button" onClick={resetToDefaults} disabled={atDefaults} className="btn btn-ghost ml-auto shrink-0 px-3 py-2 text-xs">
          Reset to defaults
        </button>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-labelledby="price-book-edges" className="rounded-2xl border border-line bg-panel p-5 shadow-soft">
          <h3 id="price-book-edges" className="text-sm font-semibold">
            Edges
          </h3>
          <p className="mt-1 text-xs leading-5 text-muted">How cut edges are finished. Edge banding and filler are counted from every piece.</p>

          <div className="mt-4 space-y-4">
            <Field changed={changed("paintedEdges")} fallback={defaultText("paintedEdges", defaults)} onUseDefault={() => save({ paintedEdges: defaults.paintedEdges })}>
              <Segmented
                label="Painted MDF, straight edges"
                value={rules.paintedEdges}
                options={[
                  { value: "banding", label: "Edge banding" },
                  { value: "filler", label: "Fill and seal" },
                ]}
                onChange={(paintedEdges) => save({ paintedEdges })}
              />
              <p className="mt-1.5 text-xs leading-5 text-muted">Curved and routed edges are always filled.</p>
            </Field>

            <Field changed={changed("rawEdges")} fallback={defaultText("rawEdges", defaults)} onUseDefault={() => save({ rawEdges: defaults.rawEdges })}>
              <Segmented
                label="Raw MDF, plywood, and laminate edges"
                value={rules.rawEdges}
                options={[
                  { value: "banding", label: "Edge banding" },
                  { value: "none", label: "Left raw" },
                ]}
                onChange={(rawEdges) => save({ rawEdges })}
              />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field changed={changed("edgeAllowanceMm")} fallback={defaultText("edgeAllowanceMm", defaults)} onUseDefault={() => save({ edgeAllowanceMm: defaults.edgeAllowanceMm })}>
                <Num
                  label="Banding allowance per edge end"
                  suffix="mm"
                  decimals={0}
                  value={rules.edgeAllowanceMm}
                  onCommit={(value) => save({ edgeAllowanceMm: Math.min(500, roundTo(value, 0)) })}
                />
              </Field>
              <Field changed={changed("edgeWastePercent")} fallback={defaultText("edgeWastePercent", defaults)} onUseDefault={() => save({ edgeWastePercent: defaults.edgeWastePercent })}>
                <Num
                  label="Banding waste"
                  suffix="%"
                  decimals={1}
                  value={rules.edgeWastePercent}
                  onCommit={(value) => save({ edgeWastePercent: Math.min(100, roundTo(value, 1)) })}
                />
              </Field>
            </div>
          </div>
        </section>

        <section aria-labelledby="price-book-paint" className="rounded-2xl border border-line bg-panel p-5 shadow-soft">
          <h3 id="price-book-paint" className="text-sm font-semibold">
            Paint
          </h3>
          <p className="mt-1 text-xs leading-5 text-muted">Coats and coverage used to work out primer and paint.</p>

          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field changed={changed("primerCoats")} fallback={defaultText("primerCoats", defaults)} onUseDefault={() => save({ primerCoats: defaults.primerCoats })}>
                <Num label="Primer coats" decimals={0} value={rules.primerCoats} onCommit={(value) => save({ primerCoats: Math.min(6, roundTo(value, 0)) })} />
              </Field>
              <Field changed={changed("topCoats")} fallback={defaultText("topCoats", defaults)} onUseDefault={() => save({ topCoats: defaults.topCoats })}>
                <Num label="Paint coats" decimals={0} value={rules.topCoats} onCommit={(value) => save({ topCoats: Math.min(6, roundTo(value, 0)) })} />
              </Field>
              <Field changed={changed("coverageM2PerLiter")} fallback={defaultText("coverageM2PerLiter", defaults)} onUseDefault={() => save({ coverageM2PerLiter: defaults.coverageM2PerLiter })}>
                <Num
                  label="Coverage m² per liter per coat"
                  decimals={1}
                  allowZero={false}
                  value={rules.coverageM2PerLiter}
                  onCommit={(value) => {
                    const next = Math.min(100, roundTo(value, 1));
                    if (next > 0) save({ coverageM2PerLiter: next });
                  }}
                />
              </Field>
              <Field changed={changed("sprayWastePercent")} fallback={defaultText("sprayWastePercent", defaults)} onUseDefault={() => save({ sprayWastePercent: defaults.sprayWastePercent })}>
                <Num
                  label="Spray loss"
                  suffix="%"
                  decimals={1}
                  value={rules.sprayWastePercent}
                  onCommit={(value) => save({ sprayWastePercent: Math.min(200, roundTo(value, 1)) })}
                />
              </Field>
            </div>

            <p className="rounded-xl bg-raised px-3.5 py-3 text-[13px] leading-5">
              For 1 m² of painted panel: <span className="font-mono">{primerLiters.toFixed(2)}</span> L primer and <span className="font-mono">{paintLiters.toFixed(2)}</span> L paint
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
