"use client";

import { Mail, SlidersHorizontal, Truck, Undo2 } from "lucide-react";
import { useEffect, useState, type KeyboardEvent } from "react";
import { formatPrice, PRICE_DASH } from "@/lib/studio/permissions";
import { useCanReadPrices } from "@/lib/studio/use-access";
import { getActiveProjectId } from "@/lib/studio/cloud";
import { getCosting, setCosting } from "@/lib/studio/costing";
import { listQuotes, QUOTE_STATUSES, setQuoteStatus, subscribeQuotes, type IssuedQuote } from "@/lib/studio/quotes";
import { editSection, sectionMark, type QuoteMeta, type QuoteSection } from "@/lib/systems/sections";

function blurOnEnter(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === "Enter") event.currentTarget.blur();
}

/** Editable client selling price for one quotation row. */
function PriceInput({ label, cents, onCommit }: { label: string; cents: number; onCommit: (cents: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? String(Math.round(cents) / 100);

  function commit(raw: string) {
    setDraft(null);
    const value = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(value) || value < 0) return;
    const next = Math.round(value * 100);
    if (next !== cents) onCommit(next);
  }

  return (
    <span className="relative shrink-0">
      <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-xs text-subtle">
        $
      </span>
      <input
        aria-label={label}
        value={shown}
        inputMode="decimal"
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={(event) => {
          if (draft !== null) commit(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setDraft(null);
            event.currentTarget.blur();
          } else blurOnEnter(event);
        }}
        className="w-28 rounded-lg border border-transparent bg-transparent py-1.5 pr-2.5 pl-6 text-right font-mono text-[13.5px] font-semibold text-ink tabular-nums transition-colors outline-none hover:border-line hover:bg-raised/40 focus:border-accent-line focus:bg-panel"
      />
    </span>
  );
}

function splitSpecLine(spec: string): { label: string | null; value: string } {
  const idx = spec.indexOf(":");
  if (idx > 0 && idx < 28) {
    return { label: spec.slice(0, idx).trim(), value: spec.slice(idx + 1).trim() };
  }
  return { label: null, value: spec };
}

function Row({ rows, index, canReadPrices }: { rows: QuoteSection[]; index: number; canReadPrices: boolean }) {
  const row = rows[index];
  const mark = sectionMark(rows, index);
  const name = mark ? `Item ${mark}` : row.title;
  const showSpecs = row.specs.length > 0;

  function save(change: Parameters<typeof editSection>[2]) {
    const current = getCosting();
    setCosting({ ...current, sections: editSection(rows, row.id, change) });
  }

  return (
    <li className="py-2">
      <div className="flex items-center gap-2.5">
        {mark ? (
          <span
            title={`Item ${mark}`}
            className="inline-flex h-6 w-7 shrink-0 items-center justify-center rounded-md border border-accent-line/60 bg-accent-soft/80 text-[11px] font-semibold text-accent"
          >
            {mark}
          </span>
        ) : (
          <span
            title={row.title}
            aria-hidden="true"
            className="inline-flex h-6 w-7 shrink-0 items-center justify-center rounded-md border border-accent-line/60 bg-accent-soft/80 text-accent"
          >
            <Truck size={13} strokeWidth={2.1} />
          </span>
        )}
        <input
          key={row.title}
          aria-label={`${name} name`}
          defaultValue={row.title}
          maxLength={120}
          onBlur={(event) => {
            const title = event.currentTarget.value.trim();
            if (title && title !== row.title) save({ title, titleEdited: true });
            else event.currentTarget.value = row.title;
          }}
          onKeyDown={blurOnEnter}
          className="-ml-1 min-w-0 flex-1 truncate rounded-lg border border-transparent bg-transparent px-2 py-1 text-[13.5px] font-medium text-ink transition-colors outline-none hover:border-line hover:bg-raised/40 focus:border-accent-line focus:bg-panel"
        />
        {canReadPrices && row.sellEdited ? (
          <button
            type="button"
            onClick={() => save({ sellEdited: false })}
            aria-label={`Reset ${name} price`}
            title="Reset to calculated price"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-accent transition-colors hover:bg-accent-soft"
          >
            <Undo2 size={13} strokeWidth={2.25} aria-hidden="true" />
          </button>
        ) : null}
        {canReadPrices ? (
          <PriceInput label={`${name} price`} cents={row.sellCents} onCommit={(sellCents) => save({ sellCents, sellEdited: true })} />
        ) : (
          <span className="w-28 shrink-0 py-1.5 pr-2.5 text-right font-mono text-[13.5px] font-semibold text-muted tabular-nums">
            {PRICE_DASH}
          </span>
        )}
      </div>

      {showSpecs ? (
        <dl className="mt-1.5 ml-9.5 space-y-1 border-l-2 border-line/80 pl-2.5 text-[11.5px] leading-4">
          {row.specs.map((spec, specIndex) => {
            const { label, value } = splitSpecLine(spec);
            return (
              <div key={`${row.id}-spec-${specIndex}`} className="grid grid-cols-[6.5rem_1fr] gap-2">
                {label ? (
                  <>
                    <dt className="font-medium text-subtle">{label}</dt>
                    <dd className="text-muted">{value}</dd>
                  </>
                ) : (
                  <dd className="col-span-2 text-muted">{value}</dd>
                )}
              </div>
            );
          })}
        </dl>
      ) : null}
    </li>
  );
}

function saveQuote(change: Partial<QuoteMeta>) {
  const current = getCosting();
  setCosting({ ...current, quote: { ...current.quote, ...change } });
}

/** Client-facing quotation rows inside the unified Price card. */
export function QuoteSections({
  rows,
  quote,
  jobTitle,
  onSendQuote,
}: {
  rows: QuoteSection[];
  quote: QuoteMeta;
  jobTitle: string;
  onSendQuote?: (quotationId: string) => void;
}) {
  const canReadPrices = useCanReadPrices();
  const [issued, setIssued] = useState<IssuedQuote[]>([]);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const projectId = getActiveProjectId();

  useEffect(() => {
    if (!projectId) return;
    let live = true;
    const load = () => void listQuotes(projectId).then((quotes) => live && setIssued(quotes));
    load();
    const stop = subscribeQuotes(load);
    return () => {
      live = false;
      stop();
    };
  }, [projectId]);

  async function changeStatus(id: string, status: string) {
    setIssued((current) => current.map((item) => (item.id === id ? { ...item, status } : item)));
    await setQuoteStatus(id, status);
  }

  return (
    <section aria-labelledby="quotation-title" className="border-b border-line px-6 py-4">
      <div className="flex items-center justify-between gap-2">
        <h3 id="quotation-title" className="text-[13.5px] font-semibold tracking-tight text-ink">
          Quotation
        </h3>
        <button
          type="button"
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((open) => !open)}
          className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
            detailsOpen
              ? "border-accent-line/70 bg-accent-soft/75 text-accent"
              : "border-line bg-panel text-muted hover:bg-raised hover:text-ink"
          }`}
        >
          <SlidersHorizontal size={12} strokeWidth={2.2} aria-hidden="true" />
          Details
        </button>
      </div>

      {detailsOpen ? (
        <div className="animate-rise mt-3 grid grid-cols-2 gap-2.5 rounded-xl border border-line bg-raised/40 p-3.5">
          <label className="col-span-2 text-[11px] font-medium text-muted">
            Title
            <input
              value={quote.title}
              onChange={(event) => saveQuote({ title: event.target.value })}
              placeholder={jobTitle}
              className="field mt-1 py-1.5 text-[13px]"
            />
          </label>
          <label className="text-[11px] font-medium text-muted">
            Attention
            <input
              value={quote.attention}
              onChange={(event) => saveQuote({ attention: event.target.value })}
              className="field mt-1 py-1.5 text-[13px]"
            />
          </label>
          <label className="text-[11px] font-medium text-muted">
            VAT %
            <input
              type="number"
              min={0}
              max={100}
              value={quote.vatPercent}
              onChange={(event) => saveQuote({ vatPercent: Number(event.target.value) })}
              className="field mt-1 py-1.5 font-mono text-[13px]"
            />
          </label>
          <label className="col-span-2 text-[11px] font-medium text-muted">
            Notes
            <textarea
              value={quote.notes}
              onChange={(event) => saveQuote({ notes: event.target.value })}
              rows={2}
              className="field mt-1 py-1.5 text-[13px]"
            />
          </label>
        </div>
      ) : null}

      {rows.length > 0 ? (
        <ul className="mt-2.5 divide-y divide-line/80">
          {rows.map((row, index) => (
            <Row key={row.id} rows={rows} index={index} canReadPrices={canReadPrices} />
          ))}
        </ul>
      ) : (
        <p className="mt-2.5 rounded-xl border border-dashed border-line bg-raised/30 px-4 py-6 text-center text-xs text-muted">
          No quotation items yet
        </p>
      )}

      {issued.length > 0 ? (
        <div className="mt-3 border-t border-line/80 pt-3">
          <ul className="space-y-1.5">
            {issued.map((item) => (
              <li key={item.id} className="flex items-center gap-2 text-xs">
                <span className="font-mono font-medium text-ink">
                  {item.ref}
                  {item.revision > 1 ? ` rev ${item.revision}` : ""}
                </span>
                <span className="font-mono text-muted tabular-nums">{formatPrice(item.grand_total_cents, canReadPrices)}</span>
                {canReadPrices ? (
                  <div className="ml-auto flex items-center gap-1.5">
                    {onSendQuote && item.pdf_path ? (
                      <button
                        type="button"
                        onClick={() => onSendQuote(item.id)}
                        aria-label={`Email ${item.ref}`}
                        title={`Email ${item.ref} PDF to client`}
                        className="inline-flex h-6.5 items-center gap-1 rounded-lg border border-line bg-panel px-2 text-[11px] font-medium text-muted transition-colors hover:border-accent-line hover:bg-accent-soft hover:text-accent"
                      >
                        <Mail size={11.5} aria-hidden="true" />
                        Send
                      </button>
                    ) : null}
                    <select
                      aria-label={`Status of ${item.ref}`}
                      value={item.status}
                      onChange={(event) => void changeStatus(item.id, event.target.value)}
                      className="rounded-lg border border-line bg-panel px-2 py-1 text-[11px] font-medium text-ink capitalize outline-none focus:border-accent-line"
                    >
                      {QUOTE_STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {status}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <span className="ml-auto rounded-lg border border-line bg-raised px-2 py-0.5 text-[11px] font-medium text-muted capitalize">
                    {item.status}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
