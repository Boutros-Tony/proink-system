import { describe, expect, it } from "vitest";
import {
  MILLS_PER_DOLLAR,
  addTokenCounts,
  extractTokenCounts,
  formatSpendMills,
  formatTokenCount,
  millsForImage,
  millsForUsage,
  readSpend,
} from "./spend";

describe("millsForUsage", () => {
  it("prices Gemini models accurately with standard input and output tokens", () => {
    expect(millsForUsage("google", "gemini-4-neon", { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBe(18 * MILLS_PER_DOLLAR);
    expect(millsForUsage("google", "gemini-3.8-flash", { inputTokens: 1_000_000, outputTokens: 0 })).toBe(0.3 * MILLS_PER_DOLLAR);
    expect(millsForUsage("google", "gemini-3.5-flash-lite", { inputTokens: 1_000_000, outputTokens: 0 })).toBe(0.1 * MILLS_PER_DOLLAR);
    expect(millsForUsage("google", "gemini-4-carbon", { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBe(24 * MILLS_PER_DOLLAR);
  });

  it("discounts cached input tokens at the Gemini 10% cache read rate", () => {
    // 1M total input where 800k are cache reads: 200k * $3 + 800k * $0.30 = $0.60 + $0.24 = $0.84
    const mills = millsForUsage("google", "gemini-4-neon", {
      inputTokens: 1_000_000,
      outputTokens: 0,
      inputTokenDetails: { noCacheTokens: 200_000, cacheReadTokens: 800_000 },
    });
    expect(mills).toBe(Math.round(0.84 * MILLS_PER_DOLLAR));
  });

  it("prices OpenAI GPT-6.3 Astra accurately including cached input reads", () => {
    expect(millsForUsage("openai", "gpt-6.3-astra", { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBe(48 * MILLS_PER_DOLLAR);
    // 1M total input where 500k are cached: 500k * $8 + 500k * $0.40 = $4.00 + $0.20 = $4.20
    const cachedMills = millsForUsage("openai", "gpt-6.3-astra", {
      inputTokens: 1_000_000,
      outputTokens: 0,
      inputTokenDetails: { noCacheTokens: 500_000, cacheReadTokens: 500_000 },
    });
    expect(cachedMills).toBe(Math.round(4.2 * MILLS_PER_DOLLAR));
  });

  it("never drops a tiny non-zero call down to zero mills", () => {
    expect(millsForUsage("google", "gemini-3.5-flash-lite", { inputTokens: 20, outputTokens: 5 })).toBe(1);
  });

  it("ignores unknown providers or empty usage", () => {
    expect(millsForUsage("local", "gemini-4-neon", { inputTokens: 100, outputTokens: 100 })).toBe(0);
    expect(millsForUsage("google", "gemini-4-neon", { inputTokens: 0, outputTokens: 0 })).toBe(0);
  });
});

describe("extractTokenCounts & addTokenCounts", () => {
  it("clamps cached and reasoning sub-counts to totals and sums cleanly", () => {
    const a = extractTokenCounts({
      inputTokens: 5000,
      outputTokens: 1200,
      inputTokenDetails: { cacheReadTokens: 3000 },
      outputTokenDetails: { reasoningTokens: 700 },
    });
    const b = extractTokenCounts({
      inputTokens: 2000,
      outputTokens: 800,
      inputTokenDetails: { cacheReadTokens: 9999 },
      outputTokenDetails: { reasoningTokens: 200 },
    });
    expect(b.cachedInputTokens).toBe(2000);
    expect(addTokenCounts(a, b)).toEqual({
      inputTokens: 7000,
      cachedInputTokens: 5000,
      outputTokens: 2000,
      reasoningTokens: 900,
    });
  });
});

describe("millsForImage", () => {
  it("prices one Nano Banana Pro picture at $0.134", () => {
    expect(millsForImage("gemini-3-pro-image")).toBe(Math.round(0.134 * MILLS_PER_DOLLAR));
  });

  it("prices one Nano Banana 2.1 picture at $0.0336", () => {
    expect(millsForImage("gemini-nano-banana-2.1")).toBe(Math.round(0.0336 * MILLS_PER_DOLLAR));
  });

  it("adds the prompt and thinking on top of the picture", () => {
    const picture = millsForImage("gemini-3-pro-image");
    const withPrompt = millsForImage("gemini-3-pro-image", { inputTokens: 1_000_000, outputTokens: 1120 });
    const withThinking = millsForImage("gemini-3-pro-image", { inputTokens: 0, outputTokens: 1120 + 1_000_000 });
    expect(withPrompt - picture).toBe(2 * MILLS_PER_DOLLAR);
    expect(withThinking - picture).toBe(12 * MILLS_PER_DOLLAR);
  });
});

describe("formatSpendMills & formatTokenCount", () => {
  it("formats zero, sub-cent, and dollar spend cleanly", () => {
    expect(formatSpendMills(0)).toBe("$0.00");
    expect(formatSpendMills(42)).toBe("<$0.01");
    expect(formatSpendMills(42, { precise: true })).toBe("$0.0004");
    expect(formatSpendMills(42_000)).toBe("$0.42");
    expect(formatSpendMills(1_234_500)).toBe("$12.35");
  });

  it("formats token counts compactly", () => {
    expect(formatTokenCount(850)).toBe("850");
    expect(formatTokenCount(14_200)).toBe("14.2k");
    expect(formatTokenCount(240_000)).toBe("240k");
    expect(formatTokenCount(1_250_000)).toBe("1.25M");
  });
});

describe("readSpend", () => {
  it("reads a note nested on a response", () => {
    expect(readSpend({ spend: { id: "a", provider: "google", model: "gemini-4-neon", mills: 500 } })).toEqual({
      id: "a",
      provider: "google",
      model: "gemini-4-neon",
      mills: 500,
    });
  });

  it("drops a note that spent nothing", () => {
    expect(readSpend({ id: "a", provider: "google", model: "gemini-4-neon", mills: 0 })).toBeNull();
  });
});
