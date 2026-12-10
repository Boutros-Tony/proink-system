"use client";

import { AlertTriangle } from "lucide-react";
import { useMemo, useState, useSyncExternalStore } from "react";
import { formatQuantity } from "@/lib/format";
import { getBooth, getServerBooth, subscribeBooth } from "@/lib/studio/local-booth";
import { formatPrice } from "@/lib/studio/permissions";
import { getPriceBook, getServerPriceBook, subscribePriceBook } from "@/lib/studio/price-book";
import { useCanReadPrices } from "@/lib/studio/use-access";
import { estimateMaterials, type MaterialUsage } from "@/lib/systems/materials";
import { bookForJob } from "@/lib/systems/modular/job-materials";
import { Drawer } from "./controls";

function boughtSummary(usage: MaterialUsage[]) {
  const boards = usage.reduce((sum, row) => (row.unit === "board" ? sum + row.quantity : sum), 0);
  const meters = usage.reduce((sum, row) => (row.unit === "m2" ? sum + row.quantity : sum), 0);
  const parts: string[] = [];
  if (boards > 0) parts.push(`${formatQuantity(boards)} ${boards === 1 ? "board" : "boards"}`);
  if (meters > 0) parts.push(`${formatQuantity(meters)} m²`);
  return parts.join(" · ");
}

function unpricedNote(count: number) {
  const piece = count === 1 ? "piece uses" : "pieces use";
  const verb = count === 1 ? "it is" : "they are";
  return `${count} ${piece} a material with no price, so ${verb} not in this total. Set “Used for” on a board in the Boards and sheets tab.`;
}

export function DesignSummary() {
  const canReadPrices = useCanReadPrices();
  const book = useSyncExternalStore(subscribePriceBook, getPriceBook, getServerPriceBook);
  const design = useSyncExternalStore(subscribeBooth, getBooth, getServerBooth);
  const estimate = useMemo(() => estimateMaterials(design.parts, bookForJob(book, design)), [design, book]);
  const [open, setOpen] = useState(false);

  const totalCents = estimate.usage.reduce((sum, usage) => sum + usage.totalCents, 0);
  const empty = estimate.usage.length === 0 && estimate.unpriced.length === 0;
  const attention = estimate.unpriced.length > 0 || estimate.usage.some((usage) => usage.oversize.length > 0);
  const bought = boughtSummary(estimate.usage);

  let summary = "Nothing drawn yet";
  if (estimate.usage.length > 0) summary = bought ? `${formatPrice(totalCents, canReadPrices)} · ${bought}` : formatPrice(totalCents, canReadPrices);
  else if (estimate.unpriced.length > 0) {
    const count = estimate.unpriced.length;
    summary = `${count} ${count === 1 ? "piece" : "pieces"} not priced`;
  }

  const summaryClass =
    estimate.usage.length > 0 ? "font-mono text-[13px] font-medium text-accent" : estimate.unpriced.length > 0 ? "text-[13px] font-medium text-warn" : "text-[13px] text-muted";

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="flex shrink-0 flex-col items-start rounded-xl border border-line bg-panel px-3.5 py-2 text-left shadow-soft transition-colors hover:border-line-strong"
      >
        <span className="eyebrow">This design</span>
        <span className={`mt-0.5 flex items-center gap-1.5 ${summaryClass}`}>
          <span>{summary}</span>
          {attention ? <AlertTriangle size={12} strokeWidth={2.25} aria-hidden="true" className="shrink-0 text-warn" /> : null}
        </span>
        {attention ? <span className="sr-only">Needs attention.</span> : null}
      </button>

      {open ? (
        <Drawer
          title="Materials for this design"
          subtitle="Boards and sheets the custom pieces need at today's prices, offcuts included."
          onClose={() => setOpen(false)}
          footer={
            <>
              <span className="text-[13px] font-semibold">Total</span>
              <span className="ml-auto font-mono text-[13px] font-medium text-accent">{formatPrice(totalCents, canReadPrices)}</span>
            </>
          }
        >
          {empty ? (
            <p className="text-sm leading-6 text-muted">Nothing drawn yet. Add pieces in the studio and the boards they need will show up here.</p>
          ) : (
            <ul className="-mx-5 -my-5 divide-y divide-line">
              {estimate.usage.map((usage) => (
                <li key={usage.materialId} className="flex items-start gap-4 px-5 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold">{usage.name}</p>
                    <p className="mt-0.5 text-xs text-muted">
                      {usage.pieces} {usage.pieces === 1 ? "piece" : "pieces"} · {usage.areaM2.toFixed(2)} m² of material, {usage.buyM2.toFixed(2)} m² to buy
                    </p>
                    {usage.oversize.length > 0 ? (
                      <p className="mt-1 flex items-start gap-1.5 text-xs text-danger">
                        <AlertTriangle size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
                        {usage.oversize.length === 1 ? `${usage.oversize[0]} is` : `${usage.oversize.length} pieces are`} bigger than a {usage.boardSize} board and will need joining.
                      </p>
                    ) : null}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-mono text-[13px] font-medium">
                      {formatQuantity(usage.quantity)} {usage.unit === "board" ? (usage.quantity === 1 ? "board" : "boards") : "m²"}
                    </p>
                    <p className="mt-0.5 font-mono text-xs text-muted">{formatPrice(usage.totalCents, canReadPrices)}</p>
                  </div>
                </li>
              ))}
              {estimate.unpriced.length > 0 ? (
                <li className="flex items-start gap-2.5 bg-warn-soft px-5 py-3 text-xs leading-5 text-ink">
                  <AlertTriangle size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-warn" />
                  {unpricedNote(estimate.unpriced.length)}
                </li>
              ) : null}
            </ul>
          )}
        </Drawer>
      ) : null}
    </>
  );
}
