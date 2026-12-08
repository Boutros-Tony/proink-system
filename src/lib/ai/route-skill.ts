import { generateText, type LanguageModelUsage, type UIMessage } from "ai";
import { readMentions } from "../studio/mentions";
import type { DesignDocument } from "../systems/modular/schema";
import { DEFAULT_HELPER_MODEL } from "./models";
import { resolveLanguageModel } from "./resolve-model";
import { isSkillId, type SkillId } from "./skills";

const ROUTER_MODEL = DEFAULT_HELPER_MODEL;
const ROUTER_TIMEOUT_MS = 4_000;

export type RouteSkillInput = {
  /** Currently active skill on the thread (sticky default). */
  currentSkill: SkillId;
  /** True when the user explicitly triggered a skill via a button, toggle, Continue, or askUser card. */
  explicit?: boolean;
  /** Current stand design document. */
  document: DesignDocument;
  /** True when the job already has priced costs or elements. */
  hasPricedCosts: boolean;
  /** True when a generated simulation render already exists on the job. */
  hasSimulation: boolean;
  /** Conversation messages including the latest turn. */
  messages: UIMessage[];
  /** Optional override for testing. */
  classify?: (prompt: string) => Promise<string>;
  /** Optional callback to record token usage when the router LLM runs. */
  onUsage?: (info: { model: string; usage: LanguageModelUsage }) => void;
};

/** Skills that are valid for the current job state (assemble & check require existing cut-list pieces). */
export function allowedSkillsForJob(document: DesignDocument): SkillId[] {
  if (document.parts.length > 0) {
    return ["pricing", "simulation", "cut_list", "assemble", "check", "assistant"];
  }
  return ["pricing", "simulation", "cut_list", "assistant"];
}

/** Extract a valid allowed SkillId from the router's reply, or fall back cleanly. */
export function parseRoutedSkill(raw: string, allowed: readonly SkillId[], fallback: SkillId): SkillId {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[`*"'.:,!?]/g, "")
    .replace(/\s+/g, "_");
  if (isSkillId(cleaned) && allowed.includes(cleaned)) return cleaned;
  // Also accept natural labels or first matching skill token inside a short response.
  const aliasMap: Record<string, SkillId> = {
    price: "pricing",
    quote: "pricing",
    quotation: "pricing",
    render: "simulation",
    image: "simulation",
    cutlist: "cut_list",
    cut_list: "cut_list",
    engineering: "cut_list",
    assemble_3d: "assemble",
    assembly: "assemble",
    production_check: "check",
    inspect: "check",
    inspection: "check",
    studio_assistant: "assistant",
    database: "assistant",
  };
  if (cleaned in aliasMap && allowed.includes(aliasMap[cleaned])) return aliasMap[cleaned];
  for (const token of cleaned.split(/[^a-z0-9_]+/).filter(Boolean)) {
    if (isSkillId(token) && allowed.includes(token)) return token;
    if (token in aliasMap && allowed.includes(aliasMap[token])) return aliasMap[token];
  }
  return allowed.includes(fallback) ? fallback : "pricing";
}

function summarizeMessage(message: UIMessage): string {
  const role = message.role === "user" ? "User" : "Assistant";
  const text = message.parts
    .flatMap((part) => (part.type === "text" && part.text.trim() ? [part.text.trim()] : []))
    .join(" ")
    .replace(/\s+/g, " ")
    .slice(0, 320);
  const files = message.parts.filter((part) => part.type === "file").length;
  const mentions = message.role === "user" ? readMentions(message.metadata).map((m) => m.label) : [];
  const tags = [
    files > 0 ? `[${files} attached ${files === 1 ? "file" : "files"}]` : "",
    mentions.length > 0 ? `[mentioned pieces: ${mentions.join(", ")}]` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const body = [tags, text].filter(Boolean).join(" ").trim();
  return body ? `${role}: ${body}` : "";
}

const SKILL_DESCRIPTIONS: Record<SkillId, string> = {
  pricing: "pricing — fast quote/estimate/proforma, board & material pricing, adding/editing cost lines, asking missing sizes for a quote. Default for new jobs with no cut list yet.",
  simulation: "simulation — generate or edit a photoreal 3D render/simulation image of a stand.",
  cut_list: "cut_list — build exact mm workshop elements/cut list, CNC outlines/shapes, merge/split/add/remove/resize/change material or thickness of pieces, or update cut-list costs.",
  assemble: "assemble — place cut-list pieces into 3D, move/rotate/flip/align pieces in 3D, fix 3D overlaps/floating, or answer questions strictly about 3D positioning.",
  check: "check — run the workshop foreman production check/inspection before Technical PDF & DXF export, or decide on inspection findings.",
  assistant: "assistant — pure studio database queries: client contacts/phone numbers/emails, saved spot sizes/locations, searching/reading old chats or past quotes, reviewing or saving workshop lessons. Never choose assistant if the user also asks to price, draw, edit pieces, or render the current job.",
};

export function buildSkillRouterPrompt(input: {
  currentSkill: SkillId;
  allowed: readonly SkillId[];
  document: DesignDocument;
  hasPricedCosts: boolean;
  hasSimulation: boolean;
  messages: UIMessage[];
}): string {
  const recent = input.messages
    .slice(-5)
    .map(summarizeMessage)
    .filter(Boolean)
    .join("\n");
  const stateLines = [
    `- Active skill right now: ${input.currentSkill}`,
    `- Cut-list pieces in job: ${input.document.parts.length}`,
    `- Assembled in 3D: ${input.document.assembled === true ? "yes" : "no"}`,
    `- Has priced costs: ${input.hasPricedCosts ? "yes" : "no"}`,
    `- Has simulation render: ${input.hasSimulation ? "yes" : "no"}`,
  ];
  const options = input.allowed.map((id) => `- ${SKILL_DESCRIPTIONS[id]}`).join("\n");
  return `You route each ProInk Studio user message to the single best specialized workshop skill.
Understand English, Arabic, Lebanese Arabizi, and typos.

<job-state>
${stateLines.join("\n")}
</job-state>

<allowed-skills>
${options}
</allowed-skills>

<rules>
1. Stay on the active skill (${input.currentSkill}) when the latest user message is a direct follow-up, answer, or refinement of the current step.
2. Switch ONLY when the latest user message clearly asks for another skill's work:
   - Pure client/contact/phone/spot-size/past-chat/past-quote/lesson lookup -> assistant
   - Asking to generate or edit a photoreal render/picture/simulation -> simulation
   - Asking to build a cut list/CNC panels, OR asking to merge, split, resize, reshape/change outline, add, remove, or change material/thickness of pieces (even after 3D assembly!) -> cut_list
   - Asking to assemble the stand in 3D, or move/rotate/flip/align pieces or fix 3D overlaps -> assemble (only if pieces > 0)
   - Asking to run the production check / foreman inspection -> check (only if pieces > 0)
   - New job with no cut list yet and an attached file or quote request -> pricing
3. Reply with ONLY ONE skill id from <allowed-skills> (exact lowercase id, nothing else).
</rules>

<recent-conversation>
${recent}
</recent-conversation>`;
}

/**
 * Automatically choose the right specialized Studio skill for a user turn.
 * Bypasses LLM routing completely (0 ms) for explicit button clicks, toggles, continuations, and askUser answers.
 */
export async function routeSkill(input: RouteSkillInput): Promise<SkillId> {
  const allowed = allowedSkillsForJob(input.document);
  const safeFallback: SkillId = allowed.includes(input.currentSkill) ? input.currentSkill : "pricing";

  // 0 ms fast-paths: explicit UI trigger, continuation, or askUser resolution.
  if (input.explicit) return safeFallback;
  const last = input.messages.at(-1);
  if (!last || last.role !== "user") return safeFallback;

  const userText = last.parts
    .flatMap((part) => (part.type === "text" ? [part.text.trim()] : []))
    .join(" ")
    .trim();
  const hasFiles = last.parts.some((part) => part.type === "file");

  // File-only message with no text: price new jobs (or stay on current job skill).
  if (!userText) {
    if (hasFiles && input.currentSkill === "assistant") return "pricing";
    return safeFallback;
  }

  const prompt = buildSkillRouterPrompt({
    currentSkill: safeFallback,
    allowed,
    document: input.document,
    hasPricedCosts: input.hasPricedCosts,
    hasSimulation: input.hasSimulation,
    messages: input.messages,
  });

  try {
    if (input.classify) {
      return parseRoutedSkill(await input.classify(prompt), allowed, safeFallback);
    }
    const resolved = resolveLanguageModel("google", ROUTER_MODEL, "low");
    if ("error" in resolved) return safeFallback;
    const result = await generateText({
      model: resolved.model,
      ...("providerOptions" in resolved ? { providerOptions: resolved.providerOptions } : {}),
      prompt,
      temperature: 0,
      maxOutputTokens: 24,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(ROUTER_TIMEOUT_MS),
    });
    input.onUsage?.({ model: ROUTER_MODEL, usage: result.usage });
    return parseRoutedSkill(result.text, allowed, safeFallback);
  } catch (error) {
    console.warn("[route-skill] fallback to current skill:", error instanceof Error ? error.message : error);
    return safeFallback;
  }
}
