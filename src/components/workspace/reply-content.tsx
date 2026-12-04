"use client";

import type { ReactNode } from "react";
import { parseReplyBlocks, type CostRow, type EstimatedItem, type OtherCostsSummary, type PastJobItem, type PricedListItem, type TableAlignment } from "@/lib/studio/reply-format";

const LEADING_PREFIX_RE = /^(Check|Fixed|Kept as drawn|Added|Note|Warning|Total|Summary|Result|Removed|Updated)\s*:\s*/i;

/**
 * Renders inline markdown (**bold**, *italic*, `code`) plus subtle automatic emphasis
 * on important workshop figures (currency amounts, multi-axis dimensions, PI quote codes).
 */
export function renderInline(text: string, options?: { emphasizeNumbers?: boolean }): ReactNode {
  const emphasizeNumbers = options?.emphasizeNumbers ?? true;
  const pattern = emphasizeNumbers
    ? /(\*\*[^*\n]+\*\*|`[^`\n]+`|(?<![*\w])\*[^*\s](?:[^*\n]*?[^*\s])?\*(?!\w)|\$[\d,]+(?:\.\d{2})?|\b\d+(?:\.\d+)?(?:\s*[×x]\s*\d+(?:\.\d+)?){1,2}(?:\s*(?:mm|cm|m)\b)?|\bPI[\s-]?\d+[A-Za-z0-9-]*\b)/g
    : /(\*\*[^*\n]+\*\*|`[^`\n]+`|(?<![*\w])\*[^*\s](?:[^*\n]*?[^*\s])?\*(?!\w))/g;

  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) parts.push(text.slice(lastIndex, match.index));
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={match.index} className="font-semibold text-ink">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code key={match.index} className="rounded bg-raised px-1.5 py-0.5 font-mono text-[12px] font-normal text-ink">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      parts.push(
        <em key={match.index} className="font-normal italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith("$")) {
      parts.push(
        <span key={match.index} className="font-semibold text-ink tabular-nums">
          {token}
        </span>,
      );
    } else if (/^PI[\s-]?\d/.test(token)) {
      parts.push(
        <span key={match.index} className="font-semibold text-brand-navy tabular-nums dark:text-ink">
          {token}
        </span>,
      );
    } else {
      // Multi-axis dimension like 89 × 38 × 130 cm or 3660 × 1830
      parts.push(
        <span key={match.index} className="font-medium text-ink tabular-nums">
          {token}
        </span>,
      );
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts.length === 0 ? text : parts;
}

/** Subtly highlights measurements like "17 mm", "1.1 mm", "18 cm", "7.3 m²" inside compact metadata text. */
function renderMetaInline(text: string): ReactNode {
  const pattern = /(\$[\d,]+(?:\.\d{2})?|\b\d+(?:\.\d+)?\s*(?:mm|cm|m²|m2)\b)/gi;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) parts.push(text.slice(lastIndex, match.index));
    const token = match[0];
    parts.push(
      <span
        key={match.index}
        className={token.startsWith("$") ? "font-semibold text-ink tabular-nums" : "font-medium text-ink/90 tabular-nums"}
      >
        {token}
      </span>,
    );
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts.length === 0 ? text : parts;
}

function renderParagraph(text: string): ReactNode {
  const prefix = LEADING_PREFIX_RE.exec(text);
  if (!prefix) return renderInline(text);
  const rest = text.slice(prefix[0].length);
  return (
    <>
      <strong className="font-semibold text-ink">{prefix[1]}:</strong> {renderInline(rest)}
    </>
  );
}

function alignClass(alignment: TableAlignment) {
  if (alignment === "right") return "text-right";
  if (alignment === "center") return "text-center";
  return "text-left";
}

function PricedTable({ title, items }: { title: string; items: PricedListItem[] }) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel">
      <div className="border-b border-line bg-raised/45 px-3 py-1.5">
        <span className="text-[11px] font-semibold tracking-[0.05em] text-muted uppercase">{title}</span>
      </div>
      <div className="divide-y divide-line/65">
        {items.map((item, index) => (
          <div key={index} className="px-3 py-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2.5 gap-y-1">
              <span className="text-[13px] leading-[1.4] font-semibold text-ink">{renderInline(item.title, { emphasizeNumbers: false })}</span>
              {item.size ? (
                <span className="shrink-0 rounded-md bg-accent-soft px-1.5 py-0.5 text-[11.5px] leading-tight font-medium text-brand-navy tabular-nums dark:text-ink">
                  {item.size}
                </span>
              ) : null}
            </div>
            {item.detail ? (
              <p className="mt-0.5 text-[12.5px] leading-[1.46] text-muted">{renderInline(item.detail)}</p>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function CostBreakdownTable({
  rows,
  otherCosts,
  total,
  docked,
}: {
  rows: CostRow[];
  otherCosts?: OtherCostsSummary;
  total?: string;
  docked: boolean;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel">
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-line bg-raised/45 text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">
            <th className="px-3 py-1.5 font-semibold">Material</th>
            {!docked ? <th className="px-3 py-1.5 font-semibold">Usage</th> : null}
            <th className="px-3 py-1.5 text-right font-semibold">Cost</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/60">
          {rows.map((row, index) => (
            <tr key={index} className="align-top transition-colors hover:bg-raised/25">
              <td className="px-3 py-2">
                <div className="text-[13px] leading-[1.35] font-semibold text-ink">{row.material}</div>
                {row.spec ? <div className="mt-0.5 text-[11.5px] leading-[1.35] text-subtle tabular-nums">{row.spec}</div> : null}
                {docked && (row.qty || row.usage) ? (
                  <div className="mt-0.5 text-[11.5px] leading-[1.35] text-muted">
                    {row.qty ? <span className="font-medium text-ink/85">{row.qty}</span> : null}
                    {row.qty && row.usage ? <span className="text-subtle"> · </span> : null}
                    {row.usage ? <span>{row.usage}</span> : null}
                  </div>
                ) : null}
              </td>
              {!docked ? (
                <td className="px-3 py-2 text-[12.5px] leading-[1.4] text-muted">
                  {row.qty ? <span className="font-medium text-ink">{row.qty}</span> : null}
                  {row.qty && row.usage ? <span className="text-subtle"> · </span> : null}
                  {row.usage ? <span>{renderMetaInline(row.usage)}</span> : null}
                </td>
              ) : null}
              <td className="px-3 py-2 text-right text-[13px] leading-[1.35] font-semibold whitespace-nowrap text-ink tabular-nums">
                {row.cost}
              </td>
            </tr>
          ))}
        </tbody>
        {otherCosts || total ? (
          <tfoot>
            {otherCosts ? (
              <tr className="border-t border-line bg-raised/35 align-top">
                <td colSpan={docked ? 1 : 2} className="px-3 py-2">
                  <div className="text-[13px] leading-[1.35] font-semibold text-ink">Other costs</div>
                  {otherCosts.details ? (
                    <p className="mt-0.5 text-[12px] leading-[1.42] text-muted">{otherCosts.details}</p>
                  ) : null}
                </td>
                <td className="px-3 py-2 text-right text-[13.5px] leading-[1.35] font-semibold whitespace-nowrap text-brand-navy tabular-nums dark:text-ink">
                  {otherCosts.amount}
                </td>
              </tr>
            ) : null}
            {total ? (
              <tr className="border-t border-line bg-raised/55">
                <td colSpan={docked ? 1 : 2} className="px-3 py-2 text-[12.5px] font-semibold text-ink">
                  Total
                </td>
                <td className="px-3 py-2 text-right text-[13.5px] font-semibold whitespace-nowrap text-brand-navy tabular-nums dark:text-ink">
                  {total}
                </td>
              </tr>
            ) : null}
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

function OtherCostsCard({ summary }: { summary: OtherCostsSummary }) {
  return (
    <div className="rounded-xl border border-line bg-raised/35 px-3 py-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[13px] font-semibold text-ink">Other costs</span>
        <span className="shrink-0 text-[13.5px] font-semibold text-brand-navy tabular-nums dark:text-ink">{summary.amount}</span>
      </div>
      {summary.details ? <p className="mt-0.5 text-[12px] leading-[1.42] text-muted">{summary.details}</p> : null}
    </div>
  );
}

function EstimatedTable({ items }: { items: EstimatedItem[] }) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel">
      <div className="flex items-center gap-1.5 border-b border-line bg-warn-soft/55 px-3 py-1.5">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" aria-hidden="true" />
        <span className="text-[11px] font-semibold tracking-[0.05em] text-warn uppercase">Estimated</span>
      </div>
      <div className="divide-y divide-line/60">
        {items.map((item, index) => (
          <div key={index} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2">
            <span className="text-[12.5px] leading-[1.42] font-medium text-ink">{renderInline(item.label, { emphasizeNumbers: false })}</span>
            {item.price ? (
              <span className="shrink-0 text-right text-[12px] leading-[1.4] text-muted tabular-nums">
                {renderMetaInline(item.price)}
              </span>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function AssumedCard({ items }: { items: string[] }) {
  return (
    <div className="rounded-xl border border-line/80 bg-raised/35 px-3 py-2.5">
      <div className="text-[11px] font-semibold tracking-[0.05em] text-subtle uppercase">Assumed</div>
      <ul className="mt-1.5 space-y-1 text-[12.5px] leading-[1.45] text-muted">
        {items.map((item, index) => (
          <li key={index} className="flex items-start gap-2">
            <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-subtle/70" aria-hidden="true" />
            <span>{renderMetaInline(item)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PastJobsCard({ raw, items }: { raw: string; items: PastJobItem[] }) {
  if (items.length === 0) {
    return (
      <p className="text-[12.5px] leading-[1.45] text-muted">
        <strong className="font-semibold text-ink">Past jobs:</strong> {renderInline(raw)}
      </p>
    );
  }
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel">
      <div className="border-b border-line bg-raised/45 px-3 py-1.5">
        <span className="text-[11px] font-semibold tracking-[0.05em] text-muted uppercase">Past jobs</span>
      </div>
      <div className="divide-y divide-line/60">
        {items.map((item, index) => (
          <div key={index} className="flex items-baseline justify-between gap-3 px-3 py-1.5 text-[12.5px] leading-[1.4]">
            <div className="min-w-0">
              <span className="font-semibold text-brand-navy tabular-nums dark:text-ink">{item.code}</span>
              {item.name ? <span className="ml-2 text-muted">{item.name}</span> : null}
            </div>
            {item.amount ? <span className="shrink-0 font-semibold text-ink tabular-nums">{item.amount}</span> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function KeyValueTable({ rows }: { rows: Array<{ label: string; value: string }> }) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel">
      <table className="w-full border-collapse text-left">
        <tbody className="divide-y divide-line/60">
          {rows.map((row, index) => (
            <tr key={index} className="align-top">
              <th scope="row" className="w-[34%] min-w-[96px] bg-raised/30 px-3 py-1.5 text-[12.5px] leading-[1.42] font-semibold text-ink">
                {row.label}
              </th>
              <td className="px-3 py-1.5 text-[12.5px] leading-[1.42] text-ink/90">{renderInline(row.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MarkdownTable({
  headers,
  alignments,
  rows,
}: {
  headers: string[];
  alignments: TableAlignment[];
  rows: string[][];
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-panel">
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-line bg-raised/45 text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">
            {headers.map((header, index) => (
              <th key={index} className={`px-3 py-1.5 font-semibold ${alignClass(alignments[index] ?? "left")}`}>
                {renderInline(header, { emphasizeNumbers: false })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line/60">
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="align-top transition-colors hover:bg-raised/25">
              {headers.map((_, colIndex) => (
                <td
                  key={colIndex}
                  className={`px-3 py-1.5 text-[12.5px] leading-[1.42] text-ink ${alignClass(alignments[colIndex] ?? "left")}`}
                >
                  {renderInline(row[colIndex] ?? "")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Structured assistant reply renderer with crisp studio typography, tables, and inline emphasis. */
export function ReplyText({ text, docked = false }: { text: string; docked?: boolean }) {
  const blocks = parseReplyBlocks(text);
  return (
    <div className="space-y-2.5">
      {blocks.map((block, index) => {
        switch (block.kind) {
          case "heading":
            return (
              <h4
                key={index}
                className={
                  block.level <= 2
                    ? "pt-0.5 text-[15px] leading-[1.35] font-semibold tracking-[-0.01em] text-brand-navy dark:text-ink"
                    : "pt-0.5 text-[13.5px] leading-[1.4] font-semibold text-ink"
                }
              >
                {renderInline(block.text, { emphasizeNumbers: false })}
              </h4>
            );
          case "priced-list":
            return <PricedTable key={index} title={block.title} items={block.items} />;
          case "cost-table":
            return <CostBreakdownTable key={index} rows={block.rows} otherCosts={block.otherCosts} total={block.total} docked={docked} />;
          case "other-costs":
            return <OtherCostsCard key={index} summary={block.summary} />;
          case "estimated":
            return <EstimatedTable key={index} items={block.items} />;
          case "assumed":
            return <AssumedCard key={index} items={block.items} />;
          case "past-jobs":
            return <PastJobsCard key={index} raw={block.raw} items={block.items} />;
          case "kv-table":
            return <KeyValueTable key={index} rows={block.rows} />;
          case "table":
            return <MarkdownTable key={index} headers={block.headers} alignments={block.alignments} rows={block.rows} />;
          case "list":
            return block.ordered ? (
              <ol key={index} className="my-1 list-decimal space-y-1 pl-5 font-normal marker:font-semibold marker:text-subtle">
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex} className="whitespace-pre-wrap">
                    {renderInline(item)}
                  </li>
                ))}
              </ol>
            ) : (
              <ul key={index} className="my-1 list-disc space-y-1 pl-5 font-normal marker:text-subtle">
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex} className="whitespace-pre-wrap">
                    {renderInline(item)}
                  </li>
                ))}
              </ul>
            );
          case "paragraph":
            return (
              <p key={index} className="font-normal whitespace-pre-wrap">
                {renderParagraph(block.text)}
              </p>
            );
        }
      })}
    </div>
  );
}
