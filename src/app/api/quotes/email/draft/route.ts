import { generateText } from "ai";
import { z } from "zod";
import { DEFAULT_HELPER_MODEL, DEFAULT_STUDIO_PROVIDER } from "@/lib/ai/models";
import {
  QUOTE_EMAIL_SYSTEM_PROMPT,
  buildQuoteEmailPrompt,
  parseQuoteEmailDraft,
} from "@/lib/ai/quote-email";
import { resolveLanguageModel } from "@/lib/ai/resolve-model";
import { spendFor } from "@/lib/ai/spend";
import { recordAiRun } from "@/lib/studio/ai-runs";
import { canSendQuotes } from "@/lib/studio/permissions";
import { requireStudio } from "@/lib/studio/server-data";

export const maxDuration = 60;

const draftRequestSchema = z.object({
  projectId: z.string().max(80).optional(),
  chatId: z.string().max(80).optional(),
  clientName: z.string().max(160).default(""),
  contactName: z.string().max(160).default(""),
  contactRole: z.string().max(160).optional(),
  senderName: z.string().max(160).optional(),
  jobTitle: z.string().max(200).default(""),
  quoteRef: z.string().max(80).nullish(),
  sections: z
    .array(
      z.object({
        title: z.string().max(160),
        size: z.string().max(120).optional(),
        sellCents: z.number().finite().min(0),
      }),
    )
    .max(30)
    .default([]),
  sellCents: z.number().finite().min(0).default(0),
  vatPercent: z.number().finite().min(0).max(100).default(11),
  vatCents: z.number().finite().min(0).default(0),
  grandTotalCents: z.number().finite().min(0).default(0),
  validityDays: z.number().int().min(1).max(365).default(2),
  productionDays: z.number().int().min(1).max(365).default(20),
  paymentTerms: z.string().max(300).default(""),
  notes: z.string().max(2000).optional(),
  instruction: z.string().max(600).optional(),
  currentSubject: z.string().max(200).optional(),
  currentBody: z.string().max(12000).optional(),
});

export async function POST(request: Request) {
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });
  if (!gate.canReadPrices || !canSendQuotes(gate.role)) {
    return Response.json({ error: "Only admins and managers can draft quotation emails." }, { status: 403 });
  }

  const raw = await request.json().catch(() => null);
  const parsed = draftRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json({ error: "Invalid email draft request." }, { status: 400 });
  }

  const providerId = DEFAULT_STUDIO_PROVIDER;
  const modelId = DEFAULT_HELPER_MODEL;
  const resolved = resolveLanguageModel(providerId, modelId, "low");
  if ("error" in resolved) return Response.json({ error: resolved.error }, { status: 503 });

  const { data: profile } = await gate.supabase
    .from("studio_profiles")
    .select("full_name")
    .eq("id", gate.userId)
    .maybeSingle();
  const senderName =
    parsed.data.senderName?.trim() ||
    (typeof profile?.full_name === "string" && profile.full_name.trim()) ||
    (gate.email ? gate.email.split("@")[0].replace(/[._-]+/g, " ") : "ProInk Team");

  const prompt = buildQuoteEmailPrompt({
    ...parsed.data,
    senderName,
  });

  try {
    const result = await generateText({
      model: resolved.model,
      ...("providerOptions" in resolved ? { providerOptions: resolved.providerOptions } : {}),
      system: QUOTE_EMAIL_SYSTEM_PROMPT,
      prompt,
    });
    const spend = spendFor(providerId, modelId, result.usage);
    await recordAiRun(gate, {
      noteId: spend?.id,
      chatId: parsed.data.chatId,
      projectId: parsed.data.projectId,
      feature: "quote_email",
      model: modelId,
      usage: result.usage,
    });

    const draft = parseQuoteEmailDraft(result.text);
    if (!draft) {
      return Response.json(
        { error: "AI did not return a clean email draft. Please try again.", ...(spend ? { spend } : {}) },
        { status: 502 },
      );
    }

    return Response.json({
      subject: draft.subject,
      body: draft.body,
      ...(spend ? { spend } : {}),
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not draft the quotation email." },
      { status: 502 },
    );
  }
}
