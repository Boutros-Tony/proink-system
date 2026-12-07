import { anthropic } from "@ai-sdk/anthropic";
import { google, type GoogleLanguageModelOptions } from "@ai-sdk/google";
import { openai } from "@ai-sdk/openai";
import type { SharedV4ProviderOptions } from "@ai-sdk/provider";
import { generateText } from "ai";
import { buildTitlePrompt, cleanGeneratedTitle, type TitleSignals } from "./chat-title-context";
import type { ProviderId } from "./models";
import { spendFor, type SpendNote } from "./spend";

export const TITLE_SYSTEM_PROMPT = `You write short, clear chat titles for ProInk Studio (a custom exhibition stand, retail display, signage, and workshop pricing app).

Rules:
- Output ONLY the title on a single line. No quotes, no markdown, no bullets, no trailing period, no "Title:" prefix.
- Keep it concise: 2 to 5 words (max 42 characters).
- Lead with the brand, client, project, or specific stand/item (plus key distinguishing spec like quantity or size if central).
- Good examples:
  - Chupa Chups Metal Stand (×300)
  - Nescafé Gold 3-Shelf Stand
  - Jacobs Krönung Coffee Stand
  - GM Jbeil Technical Stand
  - Davidoff Corner Display
  - 6×3m Exhibition Display Booth
  - Red Carton Packaging Options
  - Jacobs Past Projects Inquiry
- Never start with filler verbs like "Pricing", "Quote for", "Let's price", "Build", "Draw", "Request for", or "Attached".
- Never copy camera or screenshot filenames (like "Screenshot 2026...", "IMG_1709", "WhatsApp Image...", "00001.jpg") into the title.
- If the conversation mentions no brand or project name, describe the stand/item or question concisely from the assistant's reply or workshop pieces.
- Always write the title in clear English (preserving brand or place names like Krönung, Nescafé, L'Oréal, Jbeil, Khalde, Sour).`;

type ResolvedTitleModel = {
  provider: ProviderId;
  modelId: string;
  model: ReturnType<typeof google> | ReturnType<typeof openai> | ReturnType<typeof anthropic>;
  providerOptions?: SharedV4ProviderOptions;
};

/**
 * Pick the cheapest configured provider/model for chat title generation with thinking disabled
 * so each title costs fractions of a thousandth of a cent (~$0.00004).
 */
export function resolveTitleModel(): ResolvedTitleModel | null {
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    const modelId = "gemini-3.5-flash-lite";
    const options = {
      thinkingConfig: { thinkingLevel: "minimal", includeThoughts: false },
    } satisfies GoogleLanguageModelOptions;
    return {
      provider: "google",
      modelId,
      model: google(modelId),
      providerOptions: { google: options },
    };
  }
  if (process.env.OPENAI_API_KEY) {
    const modelId = "gpt-4.1-nano";
    return {
      provider: "openai",
      modelId,
      model: openai(modelId),
    };
  }
  if (process.env.ANTHROPIC_API_KEY) {
    const modelId = "claude-haiku-4-5";
    return {
      provider: "anthropic",
      modelId,
      model: anthropic(modelId),
    };
  }
  return null;
}

export type GeneratedChatTitle = {
  title: string;
  provider: ProviderId;
  model: string;
  spend: SpendNote | null;
};

/** Generate a short, domain-aware chat title using the cheapest available text model. */
export async function generateChatTitle(
  signals: TitleSignals,
  options?: { abortSignal?: AbortSignal },
): Promise<GeneratedChatTitle | null> {
  const prompt = buildTitlePrompt(signals);
  if (!prompt) return null;

  const resolved = resolveTitleModel();
  if (!resolved) return null;

  const timeoutSignal = AbortSignal.timeout(15_000);
  const abortSignal = options?.abortSignal ? AbortSignal.any([options.abortSignal, timeoutSignal]) : timeoutSignal;

  const result = await generateText({
    model: resolved.model,
    system: TITLE_SYSTEM_PROMPT,
    prompt,
    temperature: 0.2,
    maxOutputTokens: 32,
    ...(resolved.providerOptions ? { providerOptions: resolved.providerOptions } : {}),
    abortSignal,
  });

  const title = cleanGeneratedTitle(result.text);
  if (!title) return null;

  const spend = spendFor(resolved.provider, resolved.modelId, result.usage);
  return {
    title,
    provider: resolved.provider,
    model: resolved.modelId,
    spend,
  };
}
