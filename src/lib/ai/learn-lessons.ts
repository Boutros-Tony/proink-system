import { generateText, type UIMessage } from "ai";
import { z } from "zod";
import { MODEL_CATALOG, PROVIDERS } from "@/lib/ai/models";
import { resolveLanguageModel } from "@/lib/ai/resolve-model";
import {
  formatChatTranscript,
  LESSON_CATEGORIES,
  LESSON_SCOPES,
  type LessonCategory,
  type LessonScope,
  type StudioLesson,
} from "@/lib/studio/memory";

const CORRECTION_TEXT_RE =
  /\b(wrong|mistake|error|forgot|missed|missing|don'?t|do not|never|always|instead|too high|too low|too expensive|too cheap|no,|actually|fix|change|not right|should be|supposed to|remember|next time|from now on|we use|we never|we always|make sure|careful)\b/i;

const CORRECTION_TOOLS = new Set(["tool-editCosts", "tool-updateParts", "tool-removeParts", "tool-inspect"]);

/**
 * Fast, zero-cost heuristic to decide whether a chat contains a likely correction or mistake worth analyzing.
 * Avoids running an LLM call on simple first-turn questions or routine approvals.
 */
export function hasCorrectionSignal(messages: UIMessage[]): boolean {
  const userMessages = messages.filter((m) => m.role === "user");
  if (userMessages.length < 2) return false;

  // Check if any user message after the first contains correction language.
  for (let i = 1; i < userMessages.length; i += 1) {
    const text = (userMessages[i].parts ?? [])
      .flatMap((p) => (p.type === "text" && typeof p.text === "string" ? [p.text] : []))
      .join(" ");
    if (CORRECTION_TEXT_RE.test(text)) return true;
  }

  // Or if the chat ran editCosts / updateParts / removeParts / inspect with findings.
  for (const msg of messages) {
    if (msg.role !== "assistant") continue;
    for (const part of msg.parts ?? []) {
      if (!part || typeof part !== "object") continue;
      const type = (part as { type?: unknown }).type;
      if (typeof type === "string" && CORRECTION_TOOLS.has(type)) {
        if (type === "tool-inspect") {
          const out = (part as { output?: { inspection?: { findings?: unknown[] } } }).output;
          if ((out?.inspection?.findings?.length ?? 0) > 0) return true;
        } else {
          return true;
        }
      }
    }
  }

  return false;
}

/** Preferred model for scanning old chats and auto-learning lessons (high-signal extraction). */
const PREFERRED_LESSON_MODEL = {
  provider: "google" as const,
  model: "gemini-4-neon",
  label: "Gemini 4 Neon",
  effort: "medium" as const,
};

export function pickFastLessonModel(preferredProvider?: string) {
  // Always prefer Gemini 4 Neon when Google is configured (high accuracy for spotting workshop mistakes).
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    const neon = resolveLanguageModel(
      PREFERRED_LESSON_MODEL.provider,
      PREFERRED_LESSON_MODEL.model,
      PREFERRED_LESSON_MODEL.effort,
    );
    if (!("error" in neon)) {
      return {
        ...neon,
        provider: PREFERRED_LESSON_MODEL.provider,
        modelId: PREFERRED_LESSON_MODEL.model,
        label: PREFERRED_LESSON_MODEL.label,
      };
    }
  }

  const standards = MODEL_CATALOG.filter((item) => item.tier === "standard");
  const ordered = preferredProvider
    ? [
        ...standards.filter((item) => item.provider === preferredProvider),
        ...standards.filter((item) => item.provider !== preferredProvider),
      ]
    : standards;

  for (const option of ordered) {
    const provider = PROVIDERS.find((p) => p.id === option.provider);
    if (!provider || !process.env[provider.env]) continue;
    const resolved = resolveLanguageModel(option.provider, option.model, "low");
    if (!("error" in resolved)) return { ...resolved, provider: option.provider, modelId: option.model, label: option.label };
  }

  // Fallback to any configured provider default
  for (const provider of PROVIDERS) {
    if (!process.env[provider.env]) continue;
    const resolved = resolveLanguageModel(provider.id, provider.defaultModel, "low");
    if (!("error" in resolved)) return { ...resolved, provider: provider.id, modelId: provider.defaultModel, label: provider.defaultModel };
  }

  return null;
}

const candidateSchema = z.object({
  lessons: z.array(
    z.object({
      scope: z.enum(LESSON_SCOPES),
      category: z.enum(LESSON_CATEGORIES),
      clientName: z.string().optional(),
      mistake: z.string().min(4).max(320),
      rule: z.string().min(8).max(400),
    }),
  ),
});

export type ExtractedLesson = {
  scope: LessonScope;
  category: LessonCategory;
  clientName: string;
  mistake: string;
  rule: string;
};

const EXTRACT_SYSTEM = `You review a completed chat from ProInk Studio (an exhibition stand and retail display workshop) to extract ONLY genuinely reusable lessons from mistakes or user corrections.

Rules:
- Extract a lesson ONLY when the assistant made a clear mistake and the user (or foreman check) corrected it, OR when the user stated a reusable workshop rule or a client-specific preference/requirement.
- NEVER extract one-off job dimensions, one-off quantities, or normal first-time brief details (e.g., "this stand is 120 cm wide" is NOT a lesson).
- Keep each "rule" short (1 clear actionable sentence), concrete, and directly useful in future jobs.
- Keep each "mistake" short (1 sentence summarizing what went wrong).
- Use scope "client" ONLY for preferences/rules specific to that named client; use scope "shop" for general workshop pricing, cut-list, assembly, or quality rules.
- Skip anything already covered by the existing lessons list.
- Most chats have 0 lessons. Return at most 3 high-value lessons per chat.

Reply with ONLY valid JSON (no markdown fences, no commentary):
{"lessons":[{"scope":"shop"|"client","category":"pricing"|"cut_list"|"assembly"|"check"|"client"|"general","clientName":"optional","mistake":"what went wrong","rule":"what to do next time"}]}`;

function parseLessonJson(raw: string): ExtractedLesson[] {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return [];
  try {
    const parsed = candidateSchema.safeParse(JSON.parse(cleaned.slice(start, end + 1)));
    if (!parsed.success) return [];
    return parsed.data.lessons.slice(0, 3).map((item) => ({
      scope: item.scope,
      category: item.category,
      clientName: (item.clientName ?? "").trim(),
      mistake: item.mistake.trim(),
      rule: item.rule.trim(),
    }));
  } catch {
    return [];
  }
}

export async function extractLessonsFromChat(input: {
  title: string;
  clientName: string;
  messages: UIMessage[];
  existingLessons: StudioLesson[];
  preferredProvider?: string;
}): Promise<ExtractedLesson[]> {
  const transcript = formatChatTranscript(input.messages, 7500);
  if (transcript.trim().length < 120) return [];

  const chosen = pickFastLessonModel(input.preferredProvider);
  if (!chosen) return [];

  const existingSummary = input.existingLessons
    .slice(0, 40)
    .map((l) => `- [${l.scope}${l.clientName ? `:${l.clientName}` : ""}/${l.category}] ${l.rule}`)
    .join("\n");

  const prompt = [
    `Chat title: ${input.title || "Untitled"}`,
    `Client: ${input.clientName || "(none assigned)"}`,
    existingSummary ? `Already saved lessons (do NOT repeat these):\n${existingSummary}` : "",
    `Transcript:\n${transcript}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  try {
    const res = await generateText({
      model: chosen.model,
      system: EXTRACT_SYSTEM,
      ...("providerOptions" in chosen ? { providerOptions: chosen.providerOptions } : {}),
      messages: [{ role: "user", content: prompt }],
      temperature: 0,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(45_000),
    });

    return parseLessonJson(res.text).map((item) => ({
      ...item,
      clientName: item.scope === "client" ? item.clientName || input.clientName : "",
    }));
  } catch {
    return [];
  }
}
