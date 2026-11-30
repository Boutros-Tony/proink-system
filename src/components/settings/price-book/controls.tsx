"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { matchRanges } from "./search";

/** Shared by every tab: how a tab reports a change the user may want to take back. */
export type Notify = (message: string, undo?: () => void) => void;

export type TabProps = {
  /** What is typed in the page search box. Tabs filter their rows with it. */
  query: string;
  notify: Notify;
};

/** Two- or three-way choice. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  hideLabel = false,
  size = "md",
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  hideLabel?: boolean;
  size?: "sm" | "md";
}) {
  return (
    <div>
      <span className={hideLabel ? "sr-only" : "eyebrow"}>{label}</span>
      <div
        role="group"
        aria-label={label}
        className={`inline-flex rounded-[10px] border border-line bg-panel p-0.5 shadow-soft ${size === "sm" ? "h-[30px]" : "h-[38px]"} ${hideLabel ? "" : "mt-1.5"}`}
      >
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
            className={`rounded-lg px-3 text-xs font-semibold transition-colors ${value === option.value ? "bg-accent-soft text-accent" : "text-muted hover:text-ink"}`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A number box that saves on Enter or blur. ↑ and ↓ nudge it. Esc puts the old value back. */
export function Num({
  label,
  value,
  onCommit,
  prefix,
  suffix,
  decimals = 2,
  step = 1,
  allowZero = true,
  hideLabel = false,
  compact = false,
}: {
  label: string;
  value: number;
  onCommit: (value: number) => void;
  prefix?: string;
  suffix?: string;
  decimals?: number;
  step?: number;
  allowZero?: boolean;
  hideLabel?: boolean;
  /** Shorter box for a table row. */
  compact?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const factor = 10 ** decimals;
  const shown = draft ?? String(Math.round(value * factor) / factor);

  function accepts(next: number) {
    return Number.isFinite(next) && (allowZero ? next >= 0 : next > 0);
  }

  function commit(raw: string) {
    setDraft(null);
    const next = Math.round(Number(raw) * factor) / factor;
    if (accepts(next) && next !== value) onCommit(next);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      commit(event.currentTarget.value);
      event.currentTarget.blur();
    } else if (event.key === "Escape") {
      event.stopPropagation();
      setDraft(null);
      event.currentTarget.blur();
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const size = event.shiftKey ? step * 10 : step;
      const next = Number(event.currentTarget.value) + (event.key === "ArrowUp" ? size : -size);
      setDraft(null);
      if (accepts(next)) onCommit(Math.round(next * factor) / factor);
    }
  }

  return (
    <label className="block">
      <span className={hideLabel ? "sr-only" : "eyebrow"}>{label}</span>
      <span className={`relative block ${hideLabel ? "" : "mt-1.5"}`}>
        {prefix ? <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-xs font-semibold text-subtle">{prefix}</span> : null}
        <input
          value={shown}
          inputMode="decimal"
          onFocus={(event) => event.currentTarget.select()}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={(event) => {
            if (draft !== null) commit(event.currentTarget.value);
          }}
          onKeyDown={onKeyDown}
          className={`field font-mono ${compact ? "py-1.5 text-xs" : "py-2 text-[13px]"} ${prefix ? "pl-6" : "pl-2.5"} ${suffix ? (suffix.length > 3 ? "pr-12" : "pr-8") : "pr-2.5"}`}
        />
        {suffix ? <span aria-hidden="true" className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-[11px] text-subtle">{suffix}</span> : null}
      </span>
    </label>
  );
}

/** A text box that saves on Enter or blur. Empty text puts the old value back. Esc cancels. */
export function TextInput({
  label,
  value,
  onCommit,
  maxLength = 100,
  hideLabel = false,
  autoFocus = false,
  className = "",
}: {
  label: string;
  value: string;
  onCommit: (value: string) => void;
  maxLength?: number;
  hideLabel?: boolean;
  autoFocus?: boolean;
  className?: string;
}) {
  return (
    <label className="block min-w-0">
      <span className={hideLabel ? "sr-only" : "eyebrow"}>{label}</span>
      <input
        key={value}
        defaultValue={value}
        maxLength={maxLength}
        autoFocus={autoFocus}
        onFocus={autoFocus ? (event) => event.currentTarget.select() : undefined}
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
        className={`field ${hideLabel ? "" : "mt-1.5"} ${className}`}
      />
    </label>
  );
}

/** Text with the search words marked. */
export function Highlight({ text, query }: { text: string; query: string }) {
  const ranges = matchRanges(text, query);
  if (ranges.length === 0) return <>{text}</>;
  const parts: ReactNode[] = [];
  let at = 0;
  ranges.forEach(([start, end]) => {
    if (start > at) parts.push(text.slice(at, start));
    parts.push(
      <mark key={start} className="rounded-[3px] bg-accent-soft px-px text-accent">
        {text.slice(start, end)}
      </mark>,
    );
    at = end;
  });
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

/** A panel that slides in from the right to edit one row. Esc or the backdrop closes it. */
export function Drawer({
  title,
  subtitle,
  onClose,
  children,
  footer,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus();
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, []);

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end">
      <div aria-hidden="true" onClick={onClose} className="absolute inset-0 bg-ink/15" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : "Edit"}
        tabIndex={-1}
        className="animate-pop relative flex h-full w-full max-w-[460px] flex-col border-l border-line bg-panel shadow-float outline-none"
      >
        <header className="flex items-start gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-[15px] font-semibold tracking-tight">{title}</h3>
            {subtitle ? <div className="mt-0.5 text-xs text-muted">{subtitle}</div> : null}
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-subtle transition-colors hover:bg-raised hover:text-ink"
          >
            <X size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
        {footer ? <footer className="flex items-center gap-2 border-t border-line px-5 py-3">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}

export type RailEntry = { id: string; label: string; count: number };

/** The category list on the left of a tab. `null` is "All". */
export function CategoryRail({
  label,
  entries,
  total,
  active,
  onSelect,
}: {
  label: string;
  entries: RailEntry[];
  total: number;
  active: string | null;
  onSelect: (id: string | null) => void;
}) {
  const all: RailEntry = { id: "", label: "All", count: total };
  return (
    <nav aria-label={label} className="w-52 shrink-0">
      <ul className="sticky top-[136px] space-y-0.5">
        {[all, ...entries].map((entry) => {
          const selected = (active ?? "") === entry.id;
          return (
            <li key={entry.id || "all"}>
              <button
                type="button"
                aria-current={selected ? "true" : undefined}
                onClick={() => onSelect(entry.id || null)}
                disabled={entry.count === 0 && !selected}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors disabled:opacity-40 ${selected ? "bg-accent-soft font-semibold text-accent" : "text-ink hover:bg-raised"}`}
              >
                <span className="truncate">{entry.label}</span>
                <span className={`font-mono text-[11px] ${selected ? "text-accent" : "text-subtle"}`}>{entry.count}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Floats at the bottom while rows are selected. Pass the actions as buttons with `bulkButton`. */
export function BulkBar({ count, onClear, children }: { count: number; onClear: () => void; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <div role="toolbar" aria-label="Selected rows" className="animate-pop fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-line bg-panel py-1.5 pr-1.5 pl-4 shadow-float">
      <span className="mr-2 text-[13px] font-semibold">{count} selected</span>
      {children}
      <button type="button" aria-label="Clear selection" onClick={onClear} className="ml-1 flex h-8 w-8 items-center justify-center rounded-lg text-subtle hover:bg-raised hover:text-ink">
        <X size={15} strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}

export const bulkButton = "btn btn-ghost px-2.5 py-1.5 text-xs";
export const bulkDangerButton = "btn px-2.5 py-1.5 text-xs text-danger hover:bg-danger-soft";

/** Shown when a tab has nothing to list. */
export function EmptyState({ title, detail, action }: { title: string; detail?: string; action?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-line-strong px-6 py-12 text-center">
      <p className="text-sm font-semibold">{title}</p>
      {detail ? <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-muted">{detail}</p> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}
