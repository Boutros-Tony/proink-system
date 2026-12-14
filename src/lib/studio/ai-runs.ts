import {
  extractTokenCounts,
  millsForImage,
  millsForUsage,
  type AiFeature,
  type TokenUsage,
} from "@/lib/ai/spend";
import { DEFAULT_STUDIO_MODEL, DEFAULT_STUDIO_PROVIDER, type ProviderId } from "@/lib/ai/models";
import type { StudioGate } from "./server-data";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validUuid(value: string | null | undefined): string | null {
  return typeof value === "string" && UUID_RE.test(value.trim()) ? value.trim() : null;
}

export type RecordAiRunInput = {
  noteId?: string;
  chatId?: string | null;
  projectId?: string | null;
  feature: AiFeature;
  skill?: string | null;
  provider?: ProviderId;
  model: string;
  usage?: TokenUsage | null;
  images?: number;
  costMills?: number;
};

/**
 * Persist a single AI API call directly into public.studio_ai_runs on the server.
 * Always awaited so PostgREST actually executes the write; never throws into the caller.
 */
export async function recordAiRun(gate: StudioGate, input: RecordAiRunInput): Promise<number> {
  const counts = extractTokenCounts(input.usage);
  const images = typeof input.images === "number" && Number.isFinite(input.images) && input.images > 0 ? Math.round(input.images) : 0;
  const provider: ProviderId = input.provider ?? DEFAULT_STUDIO_PROVIDER;
  const model = input.model.trim().slice(0, 80) || DEFAULT_STUDIO_MODEL;
  const costMills =
    typeof input.costMills === "number" && Number.isFinite(input.costMills)
      ? Math.max(0, Math.round(input.costMills))
      : input.feature === "simulation" || images > 0
        ? millsForImage(model, input.usage ?? undefined)
        : millsForUsage(provider, model, input.usage);

  if (costMills === 0 && counts.inputTokens === 0 && counts.outputTokens === 0 && images === 0) {
    return 0;
  }

  const noteId = (input.noteId?.trim() || crypto.randomUUID()).slice(0, 120);
  try {
    const { error } = await gate.supabase.from("studio_ai_runs").upsert(
      {
        note_id: noteId,
        user_id: gate.userId,
        chat_id: validUuid(input.chatId),
        project_id: validUuid(input.projectId),
        mode: input.feature,
        feature: input.feature,
        skill: input.skill ? input.skill.slice(0, 40) : null,
        provider,
        model,
        input_tokens: counts.inputTokens,
        cached_input_tokens: counts.cachedInputTokens,
        output_tokens: counts.outputTokens,
        reasoning_tokens: counts.reasoningTokens,
        images,
        cost_mills: costMills,
        counted: true,
      },
      { onConflict: "note_id" },
    );
    if (error) {
      console.error("[ai-runs] failed to record AI run:", error.message);
    }
  } catch (error) {
    console.error("[ai-runs] unexpected error recording run:", error);
  }
  return costMills;
}
