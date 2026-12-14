import { formatCents } from "@/lib/format";
import { providerById, type ProviderId } from "./models";

/** Thousandths of a cent. $1 is 100,000 mills, so small model calls still add up accurately. */
export const MILLS_PER_DOLLAR = 100_000;

export const AI_FEATURES = [
  "chat",
  "simulation",
  "assemble",
  "inspect",
  "lessons_auto",
  "lessons_scan",
  "route_skill",
  "title",
  "translate",
  "materials_suggest",
  "cost_review",
  "quote_email",
] as const;

export type AiFeature = (typeof AI_FEATURES)[number];

const FEATURE_LABELS: Record<AiFeature, string> = {
  chat: "Chat & engineering",
  simulation: "Simulations",
  assemble: "3D assembly",
  inspect: "Production checks",
  lessons_auto: "Auto-lessons",
  lessons_scan: "Lesson scan",
  route_skill: "Skill routing",
  title: "Chat titles",
  translate: "Translations",
  materials_suggest: "Material labels",
  cost_review: "Cost review",
  quote_email: "Quote emails",
};

export function featureLabel(feature: string): string {
  return FEATURE_LABELS[feature as AiFeature] ?? feature.replace(/_/g, " ");
}

export type TokenUsage = {
  inputTokens?: number | null;
  outputTokens?: number | null;
  inputTokenDetails?: {
    noCacheTokens?: number | null;
    cacheReadTokens?: number | null;
  } | null;
  outputTokenDetails?: {
    textTokens?: number | null;
    reasoningTokens?: number | null;
  } | null;
};

export type TokenCounts = {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
};

export type SpendNote = {
  id: string;
  provider: ProviderId;
  model: string;
  mills: number;
};

type Rate = { prefix: string; input: number; cachedInput?: number; output: number };

/**
 * Published list prices in USD per million tokens. Longer prefixes win, so
 * gemini-3.5-flash-lite is not billed as gemini-3.5-flash.
 * Cached input reads default to 10% of the standard input price on Gemini 2.0+.
 */
const RATES: Record<ProviderId, Rate[]> = {
  openai: [
    { prefix: "gpt-6.3-astra", input: 8, cachedInput: 0.4, output: 40 },
    { prefix: "gpt-6-astra", input: 8, cachedInput: 0.4, output: 40 },
    { prefix: "gpt-4o-mini", input: 0.15, cachedInput: 0.075, output: 0.6 },
    { prefix: "gpt-4.1-nano", input: 0.1, cachedInput: 0.025, output: 0.4 },
    { prefix: "gpt-4.1-mini", input: 0.4, cachedInput: 0.1, output: 1.6 },
    { prefix: "gpt-4.1", input: 2, cachedInput: 0.5, output: 8 },
    { prefix: "gpt-4o", input: 2.5, cachedInput: 1.25, output: 10 },
    { prefix: "o4-mini", input: 1.1, cachedInput: 0.275, output: 4.4 },
    { prefix: "o3-mini", input: 1.1, cachedInput: 0.55, output: 4.4 },
    { prefix: "o3", input: 2, cachedInput: 0.5, output: 8 },
    { prefix: "o1", input: 15, cachedInput: 7.5, output: 60 },
    { prefix: "", input: 2.5, cachedInput: 1.25, output: 10 },
  ],
  anthropic: [
    { prefix: "claude-fable-5-2", input: 8, cachedInput: 0.8, output: 40 },
    { prefix: "claude-opus-5-5", input: 4, cachedInput: 0.4, output: 20 },
    { prefix: "claude-opus", input: 15, cachedInput: 1.5, output: 75 },
    { prefix: "claude-haiku", input: 0.8, cachedInput: 0.08, output: 4 },
    { prefix: "claude-sonnet", input: 3, cachedInput: 0.3, output: 15 },
    { prefix: "", input: 3, cachedInput: 0.3, output: 15 },
  ],
  google: [
    { prefix: "gemini-4-carbon", input: 4, cachedInput: 0.4, output: 20 },
    { prefix: "gemini-4-neon", input: 3, cachedInput: 0.3, output: 15 },
    { prefix: "gemini-4-argon", input: 1.25, cachedInput: 0.125, output: 10 },
    { prefix: "gemini-3.8-flash", input: 0.3, cachedInput: 0.03, output: 2.5 },
    { prefix: "gemini-3.5-flash-lite", input: 0.1, cachedInput: 0.01, output: 0.4 },
    { prefix: "gemini-3.5-pro", input: 1.25, cachedInput: 0.125, output: 10 },
    { prefix: "gemini-2.5-flash-lite", input: 0.1, cachedInput: 0.01, output: 0.4 },
    { prefix: "gemini-2.5-flash", input: 0.3, cachedInput: 0.03, output: 2.5 },
    { prefix: "gemini-2.5-pro", input: 1.25, cachedInput: 0.125, output: 10 },
    { prefix: "gemini-2.0-flash", input: 0.1, cachedInput: 0.01, output: 0.4 },
    { prefix: "gemini-1.5-flash", input: 0.075, cachedInput: 0.01875, output: 0.3 },
    { prefix: "gemini-1.5-pro", input: 1.25, cachedInput: 0.3125, output: 5 },
    { prefix: "", input: 0.3, cachedInput: 0.03, output: 2.5 },
  ],
};

/**
 * One generated picture at the default 1K size, plus the prompt and any thinking tokens.
 * The flat image price already covers the picture's own output tokens.
 */
const IMAGE_RATES: { prefix: string; imageDollars: number; imageTokens: number; input: number; thinking: number }[] = [
  { prefix: "gemini-3-pro-image", imageDollars: 0.134, imageTokens: 1120, input: 2, thinking: 12 },
  { prefix: "gemini-nano-banana-2.1", imageDollars: 0.0336, imageTokens: 1120, input: 1.5, thinking: 7.5 },
];

function nonNegInt(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

/** Normalize an AI SDK usage object into clean integer token counters. */
export function extractTokenCounts(usage?: TokenUsage | null): TokenCounts {
  if (!usage) return { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
  const inputTokens = nonNegInt(usage.inputTokens);
  const cachedInputTokens = Math.min(inputTokens, nonNegInt(usage.inputTokenDetails?.cacheReadTokens));
  const outputTokens = nonNegInt(usage.outputTokens);
  const reasoningTokens = Math.min(outputTokens, nonNegInt(usage.outputTokenDetails?.reasoningTokens));
  return { inputTokens, cachedInputTokens, outputTokens, reasoningTokens };
}

/** Combine two normalized TokenCounts (e.g. across stream steps or parallel workers). */
export function addTokenCounts(a: TokenCounts, b: TokenCounts): TokenCounts {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    reasoningTokens: a.reasoningTokens + b.reasoningTokens,
  };
}

export function countsToTokenUsage(counts: TokenCounts): TokenUsage {
  return {
    inputTokens: counts.inputTokens,
    outputTokens: counts.outputTokens,
    inputTokenDetails: {
      noCacheTokens: Math.max(0, counts.inputTokens - counts.cachedInputTokens),
      cacheReadTokens: counts.cachedInputTokens,
    },
    outputTokenDetails: {
      textTokens: Math.max(0, counts.outputTokens - counts.reasoningTokens),
      reasoningTokens: counts.reasoningTokens,
    },
  };
}

function imageRateFor(model: string) {
  const name = model.toLowerCase();
  return IMAGE_RATES.find((rate) => name.startsWith(rate.prefix));
}

/** What one image call cost, in mills. The picture is priced even when the provider reports no tokens. */
export function millsForImage(model: string, usage: TokenUsage = {}) {
  const rate = imageRateFor(model);
  if (!rate) return 0;
  const counts = extractTokenCounts(usage);
  const thinking = Math.max(0, counts.outputTokens - rate.imageTokens);
  const dollars = rate.imageDollars + (counts.inputTokens / 1_000_000) * rate.input + (thinking / 1_000_000) * rate.thinking;
  return Math.max(0, Math.round(dollars * MILLS_PER_DOLLAR));
}

export function spendForImage(providerId: string, model: string, usage?: TokenUsage, id = crypto.randomUUID()): SpendNote | null {
  const provider = providerById(providerId);
  const mills = millsForImage(model, usage);
  if (!provider || mills <= 0) return null;
  return { id, provider: provider.id, model: model.slice(0, 80) || provider.defaultModel, mills };
}

function rateFor(provider: ProviderId, model: string) {
  const name = model.toLowerCase();
  return RATES[provider].find((rate) => name.startsWith(rate.prefix)) ?? RATES[provider][RATES[provider].length - 1];
}

/**
 * What one model call cost, in mills.
 * Bills cached input reads at the model's cached rate when reported, and output tokens (including thinking) at output rate.
 */
export function millsForUsage(providerId: string, model: string, usage?: TokenUsage | null) {
  const provider = providerById(providerId);
  if (!provider || !usage) return 0;
  const { inputTokens, cachedInputTokens, outputTokens } = extractTokenCounts(usage);
  if (inputTokens === 0 && outputTokens === 0) return 0;
  const rate = rateFor(provider.id, model);
  const nonCachedInput = Math.max(0, inputTokens - cachedInputTokens);
  const cachedRate = rate.cachedInput ?? rate.input;
  const dollars =
    (nonCachedInput / 1_000_000) * rate.input +
    (cachedInputTokens / 1_000_000) * cachedRate +
    (outputTokens / 1_000_000) * rate.output;
  if (dollars <= 0) return 0;
  return Math.max(1, Math.round(dollars * MILLS_PER_DOLLAR));
}

export function spendFor(providerId: string, model: string, usage?: TokenUsage | null, id = crypto.randomUUID()): SpendNote | null {
  const provider = providerById(providerId);
  const mills = millsForUsage(providerId, model, usage);
  if (!provider || mills <= 0) return null;
  return { id, provider: provider.id, model: model.slice(0, 80) || provider.defaultModel, mills };
}

export function readSpend(value: unknown): SpendNote | null {
  if (!value || typeof value !== "object") return null;
  const raw = "spend" in value ? (value as { spend: unknown }).spend : value;
  if (!raw || typeof raw !== "object") return null;
  const { id, provider, model, mills } = raw as Record<string, unknown>;
  if (typeof id !== "string" || !id || typeof model !== "string") return null;
  if (provider !== "openai" && provider !== "anthropic" && provider !== "google") return null;
  if (typeof mills !== "number" || !Number.isFinite(mills) || mills <= 0) return null;
  return { id, provider, model: model.slice(0, 80), mills: Math.round(mills) };
}

/** Format mills as USD. Sub-cent nonzero values render as "<$0.01" (or 4 decimals when precise is true). */
export function formatSpendMills(mills: number, options?: { precise?: boolean }): string {
  const safe = Number.isFinite(mills) && mills > 0 ? mills : 0;
  if (safe === 0) return "$0.00";
  if (safe < 1000) {
    if (options?.precise) {
      const dollars = safe / MILLS_PER_DOLLAR;
      return dollars < 0.0001 ? "<$0.0001" : `$${dollars.toFixed(4)}`;
    }
    return "<$0.01";
  }
  return formatCents(safe / 1000);
}

/** Compact human token formatter (e.g., 840, 14.2k, 1.3M). */
export function formatTokenCount(tokens: number): string {
  const safe = Number.isFinite(tokens) && tokens > 0 ? Math.round(tokens) : 0;
  if (safe < 1_000) return String(safe);
  if (safe < 100_000) return `${(safe / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  if (safe < 1_000_000) return `${Math.round(safe / 1_000)}k`;
  return `${(safe / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`;
}
