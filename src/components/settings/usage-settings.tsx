"use client";

import { ArrowUpRight, ExternalLink, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { BrandMark } from "@/components/workspace/brand";
import { modelDisplayName } from "@/lib/ai/models";
import { formatSpendMills, formatTokenCount } from "@/lib/ai/spend";
import {
  fetchUsageSummary,
  subscribeUsageChanged,
  type UsageRange,
  type UsageSummary,
} from "@/lib/studio/ai-spend";

const RANGES: { id: UsageRange; label: string; heading: string }[] = [
  { id: "today", label: "Today", heading: "Today" },
  { id: "7d", label: "7d", heading: "Last 7 days" },
  { id: "30d", label: "30d", heading: "Last 30 days" },
  { id: "month", label: "Month", heading: "This month" },
  { id: "all", label: "All", heading: "All time" },
];

const AI_STUDIO_BILLING_URL = "https://aistudio.google.com/billing";
const OPENAI_BILLING_URL = "https://platform.openai.com/settings/organization/billing/overview";

function plural(count: number, one: string, many = `${one}s`) {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

export function UsageSettings({
  embedded = false,
  onOpenChat,
}: {
  embedded?: boolean;
  onOpenChat?: (chatId: string) => void;
}) {
  const [range, setRange] = useState<UsageRange>("30d");
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [loadedRange, setLoadedRange] = useState<UsageRange | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const loading = loadedRange !== range && summary === null;

  useEffect(() => {
    const controller = new AbortController();
    fetchUsageSummary(range, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        if (!data) {
          setError("Could not load usage right now.");
          return;
        }
        setError(null);
        setSummary(data);
        setLoadedRange(range);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load usage right now.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setRefreshing(false);
      });
    return () => controller.abort();
  }, [range, refreshTick]);

  useEffect(() => {
    return subscribeUsageChanged(() => {
      setRefreshTick((tick) => tick + 1);
    });
  }, []);

  const refresh = useCallback(() => {
    setRefreshing(true);
    setRefreshTick((tick) => tick + 1);
  }, []);

  const activeRangeMeta = RANGES.find((item) => item.id === range) ?? RANGES[2];
  const headline = summary?.headline;
  const totalTokens = (headline?.rangeInputTokens ?? 0) + (headline?.rangeOutputTokens ?? 0);
  const cachedPct =
    headline && headline.rangeInputTokens > 0
      ? Math.round((headline.rangeCachedInputTokens / headline.rangeInputTokens) * 100)
      : 0;
  const maxFeatureMills = Math.max(1, ...(summary?.byFeature.map((row) => row.mills) ?? [1]));

  return (
    <div className={embedded ? "px-6 py-5 pb-8" : "mx-auto max-w-4xl px-8 pt-10 pb-20"}>
      {!embedded ? (
        <header className="mb-6">
          <h2 className="text-2xl font-semibold tracking-tight">Usage</h2>
          <p className="mt-1.5 max-w-xl text-sm leading-6 text-muted">
            {summary?.personalOnly
              ? "Your estimated AI spend tracked automatically on the server across your chats, simulations, 3D assembly, and tools."
              : "Estimated AI spend tracked automatically on the server across every chat, simulation, 3D assembly, check, and background helper."}
          </p>
        </header>
      ) : null}

      {/* Top controls: provider status + range selector + billing links */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium ${
              summary?.googleReady
                ? "border-success/25 bg-success-soft text-success"
                : summary
                  ? "border-danger/25 bg-danger-soft text-danger"
                  : "border-line bg-panel text-muted"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                summary?.googleReady ? "bg-success" : summary ? "bg-danger" : "bg-subtle"
              }`}
              aria-hidden="true"
            />
            {summary ? (summary.googleReady ? "Google Gemini" : "Gemini key missing") : "Google Gemini"}
          </span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium ${
              summary?.openaiReady
                ? "border-success/25 bg-success-soft text-success"
                : summary
                  ? "border-danger/25 bg-danger-soft text-danger"
                  : "border-line bg-panel text-muted"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                summary?.openaiReady ? "bg-success" : summary ? "bg-danger" : "bg-subtle"
              }`}
              aria-hidden="true"
            />
            {summary ? (summary.openaiReady ? "OpenAI" : "OpenAI key missing") : "OpenAI"}
          </span>
          <a
            href={AI_STUDIO_BILLING_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11.5px] font-medium text-muted transition-colors hover:bg-raised hover:text-ink"
          >
            AI Studio
            <ExternalLink size={11} strokeWidth={2} aria-hidden="true" />
          </a>
          <a
            href={OPENAI_BILLING_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11.5px] font-medium text-muted transition-colors hover:bg-raised hover:text-ink"
          >
            OpenAI
            <ExternalLink size={11} strokeWidth={2} aria-hidden="true" />
          </a>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="inline-flex items-center rounded-xl border border-line bg-panel p-0.5" role="tablist" aria-label="Usage timeframe">
            {RANGES.map((item) => {
              const active = item.id === range;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setRange(item.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                    active ? "bg-accent text-on-accent shadow-soft" : "text-muted hover:text-ink"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={refresh}
            disabled={loading || refreshing}
            aria-label="Refresh usage"
            title="Refresh"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-panel text-muted transition-colors hover:bg-raised hover:text-ink disabled:opacity-50"
          >
            <RefreshCw size={12.5} strokeWidth={2} className={refreshing ? "animate-spin" : ""} aria-hidden="true" />
          </button>
        </div>
      </div>

      {loading && !summary ? (
        <div className="flex items-center justify-center gap-2.5 py-20 text-xs text-muted" aria-busy="true">
          <BrandMark size={16} spinning />
          <span>Loading AI spend…</span>
        </div>
      ) : error && !summary ? (
        <p className="mt-6 rounded-xl border border-danger/25 bg-danger-soft px-4 py-3 text-xs text-danger">{error}</p>
      ) : summary && headline ? (
        <div className="mt-4 space-y-4">
          {/* Headline Spend Cards */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-line bg-panel p-4 shadow-soft">
              <p className="text-[11px] font-medium tracking-wide text-subtle uppercase">{activeRangeMeta.heading}</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-ink">
                {formatSpendMills(headline.rangeMills)}
              </p>
              <p className="mt-1 text-[11.5px] text-muted">
                {plural(headline.rangeCalls, "call")}
                {headline.rangeImages > 0 ? ` · ${plural(headline.rangeImages, "image")}` : ""}
              </p>
            </div>

            <div className="rounded-2xl border border-line bg-panel p-4 shadow-soft">
              <p className="text-[11px] font-medium tracking-wide text-subtle uppercase">This month</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-ink">
                {formatSpendMills(headline.monthMills)}
              </p>
              <p className="mt-1 text-[11.5px] text-muted">
                Today: <span className="font-mono text-ink">{formatSpendMills(headline.todayMills)}</span>
              </p>
            </div>

            <div className="rounded-2xl border border-line bg-panel p-4 shadow-soft">
              <p className="text-[11px] font-medium tracking-wide text-subtle uppercase">All time</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-ink">
                {formatSpendMills(headline.allTimeMills)}
              </p>
              <p className="mt-1 text-[11.5px] text-muted">
                {totalTokens > 0 ? (
                  <>
                    <span className="font-mono text-ink">{formatTokenCount(totalTokens)}</span> tokens
                    {cachedPct > 0 ? ` · ${cachedPct}% cached` : ""}
                  </>
                ) : (
                  "Estimated from token & image rates"
                )}
              </p>
            </div>
          </div>

          {headline.rangeCalls === 0 ? (
            <div className="rounded-2xl border border-line bg-panel px-5 py-10 text-center">
              <p className="text-sm font-medium text-ink">No AI spend in this timeframe</p>
              <p className="mt-1 text-xs text-muted">Try switching to 30d or All time, or start a conversation.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* Breakdown by Feature */}
              <section className="overflow-hidden rounded-2xl border border-line bg-panel shadow-soft">
                <div className="border-b border-line px-4 py-3">
                  <h3 className="text-[13px] font-semibold text-ink">By feature</h3>
                  <p className="mt-0.5 text-[11px] text-muted">Where spend went across studio tools & helpers</p>
                </div>
                <ul className="divide-y divide-line">
                  {summary.byFeature.map((row) => {
                    const widthPct = Math.max(2, Math.round((row.mills / maxFeatureMills) * 100));
                    return (
                      <li key={row.feature} className="px-4 py-2.5">
                        <div className="flex items-baseline justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <span className="font-medium text-ink">{row.label}</span>
                            <span className="ml-2 text-[11px] text-subtle">
                              {plural(row.calls, "call")}
                              {row.images > 0 ? ` · ${plural(row.images, "image")}` : ""}
                            </span>
                          </div>
                          <span className="shrink-0 font-mono font-medium text-ink" title={formatSpendMills(row.mills, { precise: true })}>
                            {formatSpendMills(row.mills)}
                          </span>
                        </div>
                        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-raised">
                          <div className="h-full rounded-full bg-accent/80" style={{ width: `${widthPct}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>

              {/* Breakdown by Model */}
              <section className="flex flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-soft">
                <div className="border-b border-line px-4 py-3">
                  <h3 className="text-[13px] font-semibold text-ink">By model</h3>
                  <p className="mt-0.5 text-[11px] text-muted">Cached input reads are billed at each provider&apos;s discounted cache rate</p>
                </div>
                <ul className="flex-1 divide-y divide-line">
                  {summary.byModel.map((row) => {
                    const rowTokens = row.inputTokens + row.outputTokens;
                    const rowCached =
                      row.inputTokens > 0 ? Math.round((row.cachedInputTokens / row.inputTokens) * 100) : 0;
                    return (
                      <li key={row.model} className="flex items-center justify-between gap-3 px-4 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-ink">{row.label}</p>
                          <p className="mt-0.5 truncate font-mono text-[10.5px] text-subtle">
                            {row.model} · {plural(row.calls, "call")}
                            {row.images > 0 ? ` · ${plural(row.images, "img")}` : ""}
                            {rowTokens > 0 ? ` · ${formatTokenCount(rowTokens)} tok${rowCached > 0 ? ` (${rowCached}% cached)` : ""}` : ""}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono text-xs font-medium text-ink" title={formatSpendMills(row.mills, { precise: true })}>
                          {formatSpendMills(row.mills)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                <div className="border-t border-line bg-raised/40 px-4 py-2.5 text-[11px] leading-4 text-muted">
                  <span className="font-medium text-ink">Default stack:</span>{" "}
                  Chat {modelDisplayName(summary.activeModels.studio)} / GPT-6.3 Astra · Simulation {modelDisplayName(summary.activeModels.image)} · Helpers{" "}
                  {modelDisplayName(summary.activeModels.helper)} · Titles {modelDisplayName(summary.activeModels.title)}
                </div>
              </section>
            </div>
          )}

          {/* Top Conversations */}
          {summary.byChat.length > 0 ? (
            <section className="overflow-hidden rounded-2xl border border-line bg-panel shadow-soft">
              <div className="border-b border-line px-4 py-3">
                <h3 className="text-[13px] font-semibold text-ink">Conversations</h3>
                <p className="mt-0.5 text-[11px] text-muted">Highest-spend chats in {activeRangeMeta.heading.toLowerCase()}</p>
              </div>
              <ul className="divide-y divide-line">
                {summary.byChat.map((chat) => {
                  const content = (
                    <>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-ink">{chat.title}</p>
                        <p className="mt-0.5 truncate text-[11px] text-subtle">
                          {chat.clientName ? `${chat.clientName} · ` : ""}
                          {plural(chat.calls, "call")}
                          {chat.images > 0 ? ` · ${plural(chat.images, "image")}` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="font-mono text-xs font-medium text-ink" title={formatSpendMills(chat.mills, { precise: true })}>
                          {formatSpendMills(chat.mills)}
                        </span>
                        {onOpenChat ? <ArrowUpRight size={13} className="text-subtle" aria-hidden="true" /> : null}
                      </div>
                    </>
                  );
                  return (
                    <li key={chat.chatId}>
                      {onOpenChat ? (
                        <button
                          type="button"
                          onClick={() => onOpenChat(chat.chatId)}
                          className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-raised/70"
                        >
                          {content}
                        </button>
                      ) : (
                        <div className="flex items-center justify-between gap-3 px-4 py-2.5">{content}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {/* By Team Member (when > 1 user has tracked runs) */}
          {summary.byUser.length > 1 ? (
            <section className="overflow-hidden rounded-2xl border border-line bg-panel shadow-soft">
              <div className="border-b border-line px-4 py-3">
                <h3 className="text-[13px] font-semibold text-ink">By team member</h3>
              </div>
              <ul className="divide-y divide-line">
                {summary.byUser.map((user) => (
                  <li key={user.userId} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                    <span className="truncate font-medium text-ink">{user.name}</span>
                    <span className="shrink-0 text-muted">
                      {plural(user.calls, "call")} ·{" "}
                      <span className="font-mono font-medium text-ink">{formatSpendMills(user.mills)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
