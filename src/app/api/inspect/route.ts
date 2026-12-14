import { inspectStand } from "@/lib/ai/inspect";
import {
  DEFAULT_STUDIO_MODEL,
  DEFAULT_STUDIO_PROVIDER,
  EFFORTS,
  providerById,
  type ProviderId,
} from "@/lib/ai/models";
import { resolveLanguageModel } from "@/lib/ai/resolve-model";
import { effortForSkill } from "@/lib/ai/skills";
import { spendFor } from "@/lib/ai/spend";
import { readDesignBody } from "@/lib/files/read-design";
import { recordAiRun } from "@/lib/studio/ai-runs";
import { bookForJob } from "@/lib/systems/modular/job-materials";
import { setReview } from "@/lib/systems/modular/review";
import { loadShopPriceBook, requireStudio } from "@/lib/studio/server-data";

export const maxDuration = 120;

/** The workshop foreman looks at one finished stand. The client stores the review on the job. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    document?: unknown;
    provider?: string;
    model?: string;
    effort?: string;
    brief?: string;
    sourceKind?: string;
    chatId?: string;
    projectId?: string;
  } | null;
  if (!body) return Response.json({ error: "Send the stand to check." }, { status: 400 });
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });

  const design = readDesignBody(body.document);
  if ("error" in design) return Response.json({ error: design.error }, { status: design.status });
  if (design.document.parts.length === 0) return Response.json({ error: "There are no pieces to check yet." }, { status: 400 });

  const requestedProvider = providerById(body.provider ?? "");
  const providerId: ProviderId = requestedProvider?.id ?? DEFAULT_STUDIO_PROVIDER;
  const modelId =
    typeof body.model === "string" && body.model.trim()
      ? body.model.trim()
      : requestedProvider?.defaultModel ?? DEFAULT_STUDIO_MODEL;
  const effort = EFFORTS.find((item) => item === body.effort) ?? effortForSkill("check");
  const resolved = resolveLanguageModel(providerId, modelId, effort);
  if ("error" in resolved) return Response.json({ error: resolved.error }, { status: 503 });

  const sourceKind = body.sourceKind === "simulation" || body.sourceKind === "technical" || body.sourceKind === "3d_file" ? body.sourceKind : "description";
  const brief = typeof body.brief === "string" ? body.brief.slice(0, 8000) : "";

  try {
    const outcome = await inspectStand({
      document: design.document,
      book: bookForJob(await loadShopPriceBook(gate), design.document),
      brief,
      sourceKind,
      model: resolved.model,
      ...("providerOptions" in resolved ? { providerOptions: resolved.providerOptions } : {}),
    });
    if ("error" in outcome) {
      if ("usage" in outcome && outcome.usage) {
        await recordAiRun(gate, {
          chatId: body.chatId,
          projectId: body.projectId,
          feature: "inspect",
          skill: "check",
          provider: providerId,
          model: modelId,
          usage: outcome.usage,
        });
      }
      return Response.json({ error: outcome.error }, { status: 502 });
    }
    const review = setReview(design.document, outcome.inspection).review;
    if (!review) return Response.json({ error: "The production check could not be stored." }, { status: 502 });
    const spend = spendFor(providerId, modelId, outcome.usage);
    await recordAiRun(gate, {
      noteId: spend?.id,
      chatId: body.chatId,
      projectId: body.projectId,
      feature: "inspect",
      skill: "check",
      provider: providerId,
      model: modelId,
      usage: outcome.usage,
    });
    return Response.json({ review, ...(spend ? { spend } : {}) });
  } catch (error) {
    console.error("Production check failed", error);
    return Response.json({ error: error instanceof Error ? error.message : "The production check failed." }, { status: 502 });
  }
}
