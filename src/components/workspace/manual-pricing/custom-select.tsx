"use client";

import { Check, ChevronDown, Search } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type SelectOption = {
  value: string;
  label: string;
  hint?: string;
  badge?: string;
};

type MenuPosition = {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
};

export function CustomSelect({
  value,
  options,
  onChange,
  placeholder = "Choose an option…",
  searchPlaceholder = "Search options…",
  ariaLabel,
  compact = false,
}: {
  value: string;
  options: SelectOption[];
  onChange: (nextValue: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  ariaLabel?: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightIndex, setHighlightIndex] = useState(0);
  const [position, setPosition] = useState<MenuPosition | null>(null);

  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const selected = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  );

  const searchable = options.length > 6;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.hint?.toLowerCase().includes(q) ||
        opt.badge?.toLowerCase().includes(q),
    );
  }, [options, query]);

  const computePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const gap = 6;
    const margin = 12;
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openAbove = spaceBelow < 240 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(160, Math.min(310, (openAbove ? spaceAbove : spaceBelow) - gap));
    const width = Math.max(rect.width, 220);
    const left = Math.min(rect.left, Math.max(margin, window.innerWidth - width - margin));

    setPosition(
      openAbove
        ? { bottom: window.innerHeight - rect.top + gap, left, width, maxHeight }
        : { top: rect.bottom + gap, left, width, maxHeight },
    );
  }, []);

  const closeMenu = useCallback(() => {
    setOpen(false);
    setQuery("");
  }, []);

  const openMenu = useCallback(() => {
    computePosition();
    const currentIndex = Math.max(
      0,
      options.findIndex((opt) => opt.value === value),
    );
    setHighlightIndex(currentIndex);
    setOpen(true);
  }, [computePosition, options, value]);

  useEffect(() => {
    if (!open) return;
    computePosition();
    if (searchable) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      closeMenu();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMenu();
        triggerRef.current?.focus();
      }
    };
    const onScrollOrResize = () => computePosition();

    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [open, searchable, computePosition, closeMenu]);

  function handleSelect(nextValue: string) {
    onChange(nextValue);
    closeMenu();
    triggerRef.current?.focus();
  }

  function handleListKeyDown(event: React.KeyboardEvent) {
    if (filtered.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlightIndex((index) => (index + 1) % filtered.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlightIndex((index) => (index - 1 + filtered.length) % filtered.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = filtered[highlightIndex];
      if (target) handleSelect(target.value);
    }
  }

  const safeHighlight = filtered.length > 0 ? Math.min(highlightIndex, filtered.length - 1) : -1;

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        aria-label={ariaLabel}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={(event) => {
          if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === " ")) {
            event.preventDefault();
            openMenu();
          } else if (open) {
            handleListKeyDown(event);
          }
        }}
        className={`flex w-full items-center justify-between gap-2 rounded-xl border text-left transition-all ${
          compact ? "px-2.5 py-1.5 text-xs" : "px-3 py-2 text-[12.5px]"
        } ${
          open
            ? "border-accent bg-panel text-ink shadow-soft ring-2 ring-accent/15"
            : "border-line bg-bg text-ink hover:border-line-strong hover:bg-panel"
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className={`truncate font-medium ${selected ? "text-ink" : "text-subtle"}`}>
            {selected ? selected.label : placeholder}
          </span>
          {selected?.badge ? (
            <span className="shrink-0 rounded-md bg-raised px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted">
              {selected.badge}
            </span>
          ) : null}
        </div>
        <ChevronDown
          size={14}
          strokeWidth={2.2}
          aria-hidden="true"
          className={`shrink-0 text-subtle transition-transform duration-150 ${open ? "rotate-180 text-accent" : ""}`}
        />
      </button>

      {open && position && typeof window !== "undefined"
        ? createPortal(
            <div
              ref={menuRef}
              id={listboxId}
              role="listbox"
              onKeyDown={handleListKeyDown}
              style={{
                position: "fixed",
                top: position.top,
                bottom: position.bottom,
                left: position.left,
                width: position.width,
                zIndex: 80,
              }}
              className="animate-pop overflow-hidden rounded-xl border border-line-strong bg-panel shadow-pop"
            >
              {searchable ? (
                <div className="border-b border-line bg-raised/45 p-2">
                  <div className="relative flex items-center">
                    <Search
                      size={13}
                      strokeWidth={2.1}
                      aria-hidden="true"
                      className="pointer-events-none absolute left-2.5 text-subtle"
                    />
                    <input
                      ref={searchRef}
                      type="text"
                      value={query}
                      onChange={(event) => {
                        setQuery(event.target.value);
                        setHighlightIndex(0);
                      }}
                      placeholder={searchPlaceholder}
                      className="w-full rounded-lg border border-line bg-panel py-1.5 pr-2.5 pl-8 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                    />
                  </div>
                </div>
              ) : null}

              <div
                style={{ maxHeight: position.maxHeight }}
                className="overflow-y-auto p-1.5"
              >
                {filtered.length === 0 ? (
                  <p className="px-3 py-4 text-center text-xs text-muted">No matching options</p>
                ) : (
                  filtered.map((opt, index) => {
                    const isSelected = opt.value === value;
                    const isHighlighted = index === safeHighlight;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => setHighlightIndex(index)}
                        onClick={() => handleSelect(opt.value)}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors ${
                          isSelected
                            ? "bg-accent-soft/85 text-accent"
                            : isHighlighted
                              ? "bg-raised text-ink"
                              : "text-ink hover:bg-raised/70"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium">{opt.label}</span>
                          {opt.hint ? (
                            <span className="block truncate text-[10.5px] text-muted">{opt.hint}</span>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {opt.badge ? (
                            <span
                              className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                                isSelected ? "bg-panel/80 text-accent" : "bg-raised text-muted"
                              }`}
                            >
                              {opt.badge}
                            </span>
                          ) : null}
                          <span className="flex h-4 w-4 items-center justify-center">
                            {isSelected ? <Check size={13} strokeWidth={2.6} aria-hidden="true" /> : null}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
