/**
 * Client-side usage types, fetchers, and lightweight refresh notifications.
 * Source of truth lives on the server in public.studio_ai_runs.
 */

export type UsageRange = "today" | "7d" | "30d" | "month" | "all";

export type FeatureSpendRow = {
  feature: string;
  label: string;
  mills: number;
  calls: number;
  images: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
};

export type ModelSpendRow = {
  model: string;
  label: string;
  mills: number;
  calls: number;
  images: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
};

export type ChatSpendRow = {
  chatId: string;
  title: string;
  clientName: string;
  mills: number;
  calls: number;
  images: number;
  lastUsedAt: string;
};

export type UserSpendRow = {
  userId: string;
  name: string;
  mills: number;
  calls: number;
};

export type UsageSummary = {
  range: UsageRange;
  personalOnly?: boolean;
  googleReady: boolean;
  openaiReady?: boolean;
  activeModels: {
    studio: string;
    image: string;
    helper: string;
    title: string;
  };
  headline: {
    todayMills: number;
    monthMills: number;
    allTimeMills: number;
    rangeMills: number;
    rangeCalls: number;
    rangeImages: number;
    rangeInputTokens: number;
    rangeCachedInputTokens: number;
    rangeOutputTokens: number;
    rangeReasoningTokens: number;
  };
  byFeature: FeatureSpendRow[];
  byModel: ModelSpendRow[];
  byChat: ChatSpendRow[];
  byUser: UserSpendRow[];
};

export type ChatUsageSummary = {
  chatId: string;
  totalMills: number;
  calls: number;
  images: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  byFeature: FeatureSpendRow[];
  byModel: ModelSpendRow[];
};

type UsageListener = (chatId?: string | null) => void;
const listeners = new Set<UsageListener>();

/** Tell mounted usage views (chat pill & Usage screen) that a server AI run completed. */
export function notifyUsageChanged(chatId?: string | null) {
  listeners.forEach((listener) => listener(chatId));
}

export function subscribeUsageChanged(listener: UsageListener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Legacy helper kept for existing call sites: since all runs are recorded directly
 * on the server into studio_ai_runs, this simply refreshes mounted usage widgets.
 */
export function recordSpend(_value: unknown, chatId?: string | null) {
  void _value;
  notifyUsageChanged(chatId);
}

export async function fetchUsageSummary(range: UsageRange, signal?: AbortSignal): Promise<UsageSummary | null> {
  const tz = typeof window !== "undefined" ? new Date().getTimezoneOffset() : 0;
  const response = await fetch(`/api/usage?range=${encodeURIComponent(range)}&tz=${tz}`, { signal, cache: "no-store" });
  if (!response.ok) return null;
  return (await response.json().catch(() => null)) as UsageSummary | null;
}

export async function fetchChatUsage(chatId: string, signal?: AbortSignal): Promise<ChatUsageSummary | null> {
  if (!chatId) return null;
  const response = await fetch(`/api/usage?chatId=${encodeURIComponent(chatId)}`, { signal, cache: "no-store" });
  if (!response.ok) return null;
  return (await response.json().catch(() => null)) as ChatUsageSummary | null;
}
