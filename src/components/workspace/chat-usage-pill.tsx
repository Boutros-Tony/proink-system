"use client";

import { ChevronDown, Gauge } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatSpendMills, formatTokenCount } from "@/lib/ai/spend";
import {
  fetchChatUsage,
  subscribeUsageChanged,
  type ChatUsageSummary,
} from "@/lib/studio/ai-spend";

function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * Minimal composer pill showing this conversation's Google Gemini spend,
 * with a clean upward breakdown dropdown on click.
 */
export function ChatUsagePill({ chatId, busy = false }: { chatId: string; busy?: boolean }) {
  const [usage, setUsage] = useState<ChatUsageSummary | null>(null);
  const [openChatId, setOpenChatId] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const prevBusyRef = useRef(busy);

  const open = Boolean(chatId) && openChatId === chatId;

  // Load whenever switching conversations or triggered to refresh.
  useEffect(() => {
    if (!chatId) return;
    const controller = new AbortController();
    fetchChatUsage(chatId, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) setUsage(next);
      })
      .catch(() => {
        // Ignore abort / transient fetch errors in the quiet composer pill.
      });
    return () => controller.abort();
  }, [chatId, refreshTick]);

  // Refresh when any AI call in this chat finishes (plus a delayed pass for background after() runs).
  useEffect(() => {
    let followUp: ReturnType<typeof setTimeout> | null = null;
    const unsub = subscribeUsageChanged((changedChatId) => {
      if (changedChatId && changedChatId !== chatId) return;
      setRefreshTick((tick) => tick + 1);
      if (followUp) clearTimeout(followUp);
      followUp = setTimeout(() => {
        setRefreshTick((tick) => tick + 1);
      }, 1500);
    });
    return () => {
      unsub();
      if (followUp) clearTimeout(followUp);
    };
  }, [chatId]);

  // Also refresh when a turn transitions from busy -> idle (covers stopped/aborted turns too).
  useEffect(() => {
    const wasBusy = prevBusyRef.current;
    prevBusyRef.current = busy;
    if (wasBusy && !busy && chatId) {
      const timer = setTimeout(() => {
        setRefreshTick((tick) => tick + 1);
      }, 450);
      return () => clearTimeout(timer);
    }
  }, [busy, chatId]);

  // Close on outside click or Escape.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpenChatId(null);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpenChatId(null);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const activeUsage = usage && usage.chatId === chatId ? usage : null;
  if (!activeUsage || (activeUsage.calls === 0 && activeUsage.totalMills === 0)) {
    return null;
  }

  const totalTokens = activeUsage.inputTokens + activeUsage.outputTokens;
  const cachedPct =
    activeUsage.inputTokens > 0 ? Math.round((activeUsage.cachedInputTokens / activeUsage.inputTokens) * 100) : 0;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Google Gemini spend for this conversation"
        onClick={() => {
          if (open) {
            setOpenChatId(null);
          } else {
            setOpenChatId(chatId);
            setRefreshTick((tick) => tick + 1);
          }
        }}
        className={`flex h-7 items-center gap-1 rounded-full border px-2 text-[11.5px] font-medium transition-colors ${
          open
            ? "border-accent-line bg-accent-soft text-accent"
            : "border-transparent bg-transparent text-muted hover:border-line hover:bg-raised hover:text-ink"
        }`}
      >
        <Gauge size={12} strokeWidth={2} className="shrink-0" aria-hidden="true" />
        <span className="font-mono tabular-nums">{formatSpendMills(activeUsage.totalMills)}</span>
        <ChevronDown
          size={11}
          strokeWidth={2}
          className={`shrink-0 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Conversation usage"
          className="animate-pop absolute bottom-full left-0 z-40 mb-2 w-64 overflow-hidden rounded-2xl border border-line bg-panel shadow-pop"
        >
          <div className="flex items-baseline justify-between gap-3 border-b border-line px-3.5 py-2.5">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-muted">Conversation spend</p>
              <p className="mt-0.5 text-[10.5px] text-subtle">
                {plural(activeUsage.calls, "call")}
                {activeUsage.images > 0 ? ` · ${plural(activeUsage.images, "image")}` : ""}
              </p>
            </div>
            <span
              className="shrink-0 font-mono text-sm font-semibold tabular-nums text-ink"
              title={formatSpendMills(activeUsage.totalMills, { precise: true })}
            >
              {formatSpendMills(activeUsage.totalMills)}
            </span>
          </div>

          {totalTokens > 0 ? (
            <div className="flex items-center justify-between gap-2 border-b border-line bg-raised/45 px-3.5 py-1.5 text-[10.5px] text-muted">
              <span className="font-mono tabular-nums">
                {formatTokenCount(activeUsage.inputTokens)} in · {formatTokenCount(activeUsage.outputTokens)} out
              </span>
              {cachedPct > 0 ? <span className="text-success">{cachedPct}% cached</span> : null}
            </div>
          ) : null}

          <ul className="max-h-56 divide-y divide-line/60 overflow-y-auto px-3.5 py-1">
            {activeUsage.byFeature.map((row) => (
              <li key={row.feature} className="flex items-center justify-between gap-2 py-1.5 text-[11.5px]">
                <span className="min-w-0 truncate text-ink">
                  {row.label}
                  <span className="ml-1 text-[10.5px] text-subtle">×{row.calls}</span>
                </span>
                <span
                  className="shrink-0 font-mono tabular-nums text-muted"
                  title={formatSpendMills(row.mills, { precise: true })}
                >
                  {formatSpendMills(row.mills)}
                </span>
              </li>
            ))}
          </ul>

          {activeUsage.byModel.length > 0 ? (
            <div className="border-t border-line bg-raised/35 px-3.5 py-2 text-[10.5px] text-subtle">
              <p className="truncate">{activeUsage.byModel.map((m) => m.label).join(" · ")}</p>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
