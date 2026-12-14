import {
  convertToModelMessages,
  createIdGenerator,
  createUIMessageStreamResponse,
  generateText,
  isToolUIPart,
  stepCountIs,
  streamText,
  toUIMessageStream,
  tool,
  type UIMessage,
  type UIMessageChunk,
} from "ai";
import { after } from "next/server";
import { z } from "zod";
import { enableDevtools } from "@/lib/ai/devtools";
import { dataRefs, equipmentSuggestions, resolveSuggestions } from "@/lib/ai/cost-review";
import { editFromMessages } from "@/lib/ai/image-edit";
import { generateStandSimulation, resolveImageModel } from "@/lib/ai/generate-stand-image";
import { IMAGE_TOOLS, imagePrompt, SIMULATION_TOOLS } from "@/lib/ai/image-prompt";
import { ASSISTANT_TOOLS, assistantPrompt } from "@/lib/ai/assistant-prompt";
import { briefInspection } from "@/lib/ai/brief-inspection";
import { CHECK_TOOLS, checkPrompt } from "@/lib/ai/check-prompt";
import { createChatLog, readStepCount } from "@/lib/ai/chat-timing";
import { inspectionFiles, jobBrief } from "@/lib/ai/job-brief";
import { inspectStand } from "@/lib/ai/inspect";
import { extractLessonsFromChat, hasCorrectionSignal } from "@/lib/ai/learn-lessons";
import { createToolGate, runGated, type GateMode } from "@/lib/ai/tool-gate";
import { briefPriceBoards, priceBoardPieces, rememberItem } from "@/lib/ai/price-boards";
import { PRICE_TOOLS, pricePrompt } from "@/lib/ai/price-prompt";
import { CUT_LIST_TOOLS, quotePrompt, type QuoteSource } from "@/lib/ai/quote-prompt";
import { effortForSkill, isSkillId, type SkillId } from "@/lib/ai/skills";
import { routeSkill } from "@/lib/ai/route-skill";
import { pastQuotesAvailable, searchPastJobs } from "@/lib/archive/past-quotes";
import {
  DEFAULT_STUDIO_MODEL,
  DEFAULT_STUDIO_PROVIDER,
  EFFORTS,
  findImageModel,
  providerById,
  supportsEffort,
  type ProviderId,
} from "@/lib/ai/models";
import { resolveLanguageModel } from "@/lib/ai/resolve-model";
import { seedCatalog } from "@/lib/systems/catalog";
import { addExtras, applyCostEdits, applyCosting, dropCutExtras, extraKey, isCutExtraKey, readCosting, replaceCutExtras, type CostEdit, type ExtraLine } from "@/lib/systems/costing";
import { applyPriceBook } from "@/lib/systems/materials";
import {
  LESSON_CATEGORIES,
  LESSON_SCOPES,
  loadActiveClientContext,
  loadRelevantLessons,
  lookupClients,
  readPastChat,
  saveLessonRecord,
  searchPastChats,
  STUDIO_MEMORY_TOOLS,
} from "@/lib/studio/memory";
import {
  chatRun,
  expandStoredFiles,
  loadProjectSimulation,
  loadShopPriceBook,
  loadStoredChatMessages,
  redactMessagesForPriceHidden,
  requireStudio,
  saveProjectWork,
} from "@/lib/studio/server-data";
import { stripCostingPrices, stripDocumentPrices } from "@/lib/studio/permissions";
import { rehydrateProviderMetadata } from "@/lib/studio/transcript";
import { changeReport, describePart } from "@/lib/systems/modular/change-report";
import { elementDraftSchema, placeElements, resolveItemId } from "@/lib/systems/modular/elements";
import { bookForJob, addJobMaterial } from "@/lib/systems/modular/job-materials";
import { addParts, editableIds, moveParts, partIds, removeParts, updateParts } from "@/lib/systems/modular/ops";
import { applyDesignPatch } from "@/lib/systems/modular/patch";
import { arrangeParts, checkAssembly, placementSchema, type Placement } from "@/lib/systems/modular/assemble";
import {
  ASSEMBLE_ONLY_TOOLS,
  ASSEMBLE_PARALLEL_TOOLS,
  assembleFollowUpPrompt,
  assemblePrompt,
  assemblyBatchPlan,
  buildAssemblySections,
  isAssembleFollowUp,
  masterLayoutPrompt,
  MAX_BATCH_PIECES,
  nextAssemblyBatch,
  sectionWorkerPrompt,
} from "@/lib/ai/assemble-prompt";
import { produceDesign } from "@/lib/systems/modular/produce";
import { setReview } from "@/lib/systems/modular/review";
import { applyItemEdits, buildSections } from "@/lib/systems/sections";
import {
  designPatchSchema,
  partChangesSchema,
  partDraftSchema,
  partMaterialSchema,
  type DesignDocument,
} from "@/lib/systems/modular/schema";
import { validateDesign } from "@/lib/systems/modular/validate";
import { QUOTE_GROUPS } from "@/lib/systems/types";
import { applyTemplate, getTemplate, templateCatalog } from "@/lib/systems/templates";
import { readDesignBody } from "@/lib/files/read-design";
import {
  addTokenCounts,
  countsToTokenUsage,
  extractTokenCounts,
  spendFor,
  type TokenCounts,
  type TokenUsage,
} from "@/lib/ai/spend";
import { recordAiRun } from "@/lib/studio/ai-runs";
import { mentionNote, readMentions } from "@/lib/studio/mentions";
import { BLENDER_SECTION, BLENDER_TOOLS } from "@/lib/ai/blender-prompt";
import { blenderAllowed, failed, lookInBlender, pullFromBlender, pushToBlender, runInBlender } from "@/lib/blender/bridge";
import type { LookReply } from "@/lib/blender/protocol";
import { attachedPictures, pictureList, zoomPicture } from "@/lib/ai/zoom";
import {
  ASSEMBLE_FINAL_SOFT_LIMIT_MS_LOCAL,
  ASSEMBLE_FINAL_SOFT_LIMIT_MS_PROD,
  clearContinuationFlag,
  continuationMetadata,
  DEFERRED_TOOL_NOTE,
  deferredAssembleZones,
  HEAVY_TOOL_LIMIT_MS_LOCAL,
  HEAVY_TOOL_LIMIT_MS_PROD,
  MAX_CONTINUATIONS,
  placedIdsFromTrailingAssembly,
  readContinuationCount,
  RUN_LIMIT_MS_LOCAL,
  RUN_LIMIT_MS_PROD,
  sanitizeDanglingToolCalls,
  SECTION_DEFER_LIMIT_MS_LOCAL,
  SECTION_DEFER_LIMIT_MS_PROD,
  SOFT_LIMIT_MS_LOCAL,
  SOFT_LIMIT_MS_PROD,
  WORKER_BUDGET_MS_LOCAL,
  WORKER_BUDGET_MS_PROD,
} from "@/lib/ai/turn-continuation";

export const maxDuration = 300;

// Vercel Hobby caps every request at 300s. We pause cleanly at SOFT_LIMIT_MS between steps and defer heavy
// nested sub-calls (assemble, inspect) after HEAVY_TOOL_LIMIT_MS so each gets a fresh 300s request.
// Locally there is no hosting limit, so a slow model can finish in one request.
const LOCAL = process.env.NODE_ENV === "development";
const RUN_LIMIT_MS = LOCAL ? RUN_LIMIT_MS_LOCAL : RUN_LIMIT_MS_PROD;
const ASSEMBLE_LIMIT_MS = LOCAL ? RUN_LIMIT_MS_LOCAL : RUN_LIMIT_MS_PROD;
const SOFT_LIMIT_MS = LOCAL ? SOFT_LIMIT_MS_LOCAL : SOFT_LIMIT_MS_PROD;
const HEAVY_TOOL_LIMIT_MS = LOCAL ? HEAVY_TOOL_LIMIT_MS_LOCAL : HEAVY_TOOL_LIMIT_MS_PROD;
const SECTION_DEFER_LIMIT_MS = LOCAL ? SECTION_DEFER_LIMIT_MS_LOCAL : SECTION_DEFER_LIMIT_MS_PROD;
const ASSEMBLE_FINAL_SOFT_LIMIT_MS = LOCAL ? ASSEMBLE_FINAL_SOFT_LIMIT_MS_LOCAL : ASSEMBLE_FINAL_SOFT_LIMIT_MS_PROD;
const WORKER_BUDGET_MS = LOCAL ? WORKER_BUDGET_MS_LOCAL : WORKER_BUDGET_MS_PROD;
const WORKER_CALL_TIMEOUT_MS = 90_000;
const PARALLEL_SECTION_CONCURRENCY = 6;

/** Hard timeout race with a real AbortController (avoids Node 20 AbortSignal.any socket-hang bugs). */
async function withCallTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parentSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort(parentSignal?.reason ?? new Error("Aborted"));
  if (parentSignal) {
    if (parentSignal.aborted) {
      onParentAbort();
      throw new Error("Aborted");
    }
    parentSignal.addEventListener("abort", onParentAbort, { once: true });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s`);
      controller.abort(err);
      reject(err);
    }, timeoutMs);
  });
  try {
    return await Promise.race([run(controller.signal), timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
    parentSignal?.removeEventListener("abort", onParentAbort);
  }
}

/**
 * Unconstrained tool input schemas for Gemini serving: avoids array min/max and numeric bounds
 * that cause Gemini's constrained-decoding compiler to reject or stall ("too many states for serving").
 * Exact numeric/corner validation still runs in TypeScript via placementSchema inside execute().
 */
const workerArrangeSchema = z.object({
  pieces: z.array(
    z.object({
      id: z.string(),
      x: z.number(),
      y: z.number(),
      z: z.number(),
      width: z.number(),
      height: z.number(),
      depth: z.number(),
      rotation: z.number().optional(),
      tilt: z.number().optional(),
      corner: z.string().optional(),
    }),
  ),
});

const assembleZonesSchema = z.object({
  zones: z.array(
    z.object({
      sectionId: z.string(),
      x: z.number(),
      y: z.number(),
      z: z.number(),
      width: z.number(),
      height: z.number(),
      depth: z.number(),
      note: z.string().optional(),
    }),
  ),
});
const SIDE_FACE =
  "On the side face the left edge is the front, toward the viewer, and the right edge is the back: topLeft is the top front corner, topRight the top back, bottomLeft the bottom front, bottomRight the bottom back. A chamfer's x and a hole's x run from the front edge toward the back.";
const OUTLINE =
  "outline draws any shape on the shaped face, straight or round, for a shape corners and chamfers cannot make: its points in order counterclockwise, [x, y] in mm from that face's bottom-left corner, 3 to 48 points. A side panel 400 deep and 1200 high with a sloping front and a 50 mm toe step 100 mm high is face side with outline [[0,0],[400,0],[400,1200],[150,1200],[50,100],[0,100]]. " +
  "A third number makes the edge from that point to the next a true circular arc: 1 is a half circle, 0.414 a quarter circle, 0.2 a gentle curve, above 1 more than a half circle; positive bulges outward, negative cuts inward. Never draw a curve as many short straight edges. A cloud 2400 wide and 1400 high is [[300,0],[2100,0,1],[2100,600,1],[1600,1000,1],[800,1000,1],[300,600,1]]: a flat bottom, then five round bumps. An arch-topped panel 1000 wide and 2000 high is [[0,0],[1000,0],[1000,1500,1],[0,1500]]. A round disc is four points with 0.414 each. " +
  "An arc that would run off the face is flattened, so keep each bump inside the box. It replaces corners and chamfers, openings are still cut inside it, and null goes back to a rectangle. The box stays the outline's full size.";
const ROUND_AND_TUBE =
  "A cylinder stands upright, width its bottom diameter and height its height, and may set round for anything turned about its axis: top is the top diameter (0 makes a cone, smaller than width a tapered column or lamp shade); wall makes it hollow with that wall in mm (a drum, a ring planter, a pipe); sweep below 360 builds only that many degrees of the circle, centered on the front, with flat cut faces toward the back (180 is a half column against a wall, 90 a quarter-round corner). profile draws its side as [radius, height] points from the bottom up with the same arc bulges as an outline, for a dome, a ball, a vase, a bollard, or a podium with a lip: a dome 1200 wide and 600 high is [[600,0,0.414],[0,600]], a ball 600 across is [[0,0,1],[0,600]]. round null makes it a plain cylinder. Never build a cone, dome, sphere, or half column from boxes or stacked discs. " +
  "shape tube is a round bar, pipe, neon line, or hoop running along a path: the box is the space it fills, depth is the bar's diameter, and path is its centerline on the face set by face (front by default), [x, y] mm points from that face's bottom-left corner, 2 to 48 points, with the same arc bulges. closed true joins the last point to the first. A hoop 1000 across in 40 mm pipe is a box 1000 × 1000 × 40 with path [[0,500,1],[1000,500,1]] and closed true; a floor-to-ceiling handrail bent once is two points and one more. A neon script or line drawing is one tube per stroke. Never draw a pipe or neon as many short boxes.";

enableDevtools();

/**
 * The chat shows which pieces a message was about as chips. The model cannot see chips,
 * so each user message gets a short note naming the pieces and ids it meant. That keeps
 * "make it taller" pointing at the right piece even after the selection changes.
 */
function withMentions(messages: UIMessage[]): UIMessage[] {
  return messages.map((message) => {
    if (message.role !== "user") return message;
    const note = mentionNote(readMentions(message.metadata));
    if (!note) return message;
    return { ...message, parts: [...message.parts, { type: "text" as const, text: note }] };
  });
}

function isDesignDocument(value: unknown): value is DesignDocument {
  return Boolean(value && typeof value === "object" && (value as DesignDocument).schemaVersion === 1 && Array.isArray((value as DesignDocument).parts));
}

function textList(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** What quote mode sends the model instead of the whole design. The chat still stores the full result. */
function briefQuoteResult(output: unknown) {
  if (isDesignDocument(output)) return `${output.parts.length} pieces are in the job. Their sizes and materials are in the system prompt.`;
  if (!output || typeof output !== "object") return "Done.";
  const record = output as Record<string, unknown>;
  if (typeof record.error === "string") return record.error;
  const lines: string[] = [];
  if (Array.isArray(record.ids)) {
    const names = new Map(isDesignDocument(record.document) ? record.document.parts.map((part) => [part.id, part.name]) : []);
    const listed = record.ids.slice(0, 60).map((id) => `${id} "${names.get(String(id)) ?? id}"`);
    lines.push(`New pieces: ${listed.join(", ")}.`);
  }
  if (Array.isArray(record.boards)) {
    for (const board of record.boards) {
      if (!board || typeof board !== "object") continue;
      const item = board as { name?: string; boards?: number; size?: string | null; totalCents?: number };
      lines.push(`${item.name ?? "Board"}${item.size ? `, ${item.size}` : ""}: ${item.boards ?? 0} at $${((item.totalCents ?? 0) / 100).toFixed(2)}.`);
    }
  }
  if (Array.isArray(record.missing) && record.missing.length > 0) lines.push(`Missing ids: ${record.missing.join(", ")}.`);
  if (Array.isArray(record.locked) && record.locked.length > 0) lines.push(`Locked ids: ${record.locked.join(", ")}.`);
  if (typeof record.printed === "string" && record.printed.trim()) lines.push(`Blender printed:\n${record.printed.trim()}`);
  if (typeof record.blender === "string") lines.push(`Blender: ${record.blender}`);
  if (textList(record.notes).length > 0) lines.push(`From Blender: ${textList(record.notes).join(" ")}`);
  if (isDesignDocument(record.document)) {
    const total = record.document.parts.length;
    const count = `${total} ${total === 1 ? "piece is" : "pieces are"} in the job.`;
    lines.push(Array.isArray(record.changed) ? count : `${count} Their sizes and materials are in the system prompt.`);
  }
  if (Array.isArray(record.issues)) {
    const errors = record.issues.flatMap((issue) => (issue && typeof issue === "object" && (issue as { severity?: string }).severity === "error" && typeof (issue as { message?: string }).message === "string" ? [(issue as { message: string }).message] : []));
    if (errors.length > 0) lines.push(`Errors: ${errors.slice(0, 5).join(" ")}`);
  }
  if (typeof record.materialId === "string") lines.push(`materialId ${record.materialId}.${typeof record.note === "string" ? ` ${record.note}` : ""}`);
  if (record.inspection && typeof record.inspection === "object") lines.push(briefInspection(output));
  const report: string[] = [];
  const changed = textList(record.changed);
  if (changed.length > 0) {
    const shown = changed.slice(0, 60);
    report.push("Changed:", ...shown);
    if (changed.length > shown.length) report.push(`…and ${changed.length - shown.length} more`);
  }
  const adjusted = textList(record.adjusted);
  if (adjusted.length > 0) report.push("Adjusted:", ...adjusted);
  const unchanged = textList(record.unchanged);
  if (unchanged.length > 0) report.push(`Not changed: ${unchanged.join(", ")}.`);
  const removed = textList(record.removed);
  if (removed.length > 0) report.push(`Removed: ${removed.join(", ")}.`);
  return [lines.join(" "), report.join("\n")].filter(Boolean).join("\n") || "Done.";
}

/** Pricing mode hides the document that suggestCosts returns for the client. The model still sees each line. */
function briefSuggestCosts(output: unknown) {
  if (!output || typeof output !== "object") return "Done.";
  const record = output as {
    error?: string;
    suggestions?: { description?: string; quantity?: number; unit?: string; unitCents?: number; source?: string }[];
    totalCents?: number;
    note?: string;
    alreadyOnCostNote?: string;
    countedByStudioNote?: string;
  };
  if (record.error) return record.error;
  const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
  const lines = (record.suggestions ?? []).map((line) => {
    const total = Math.round((line.quantity ?? 0) * (line.unitCents ?? 0));
    return `- ${line.description ?? "Line"}: ${line.quantity ?? 0} ${line.unit ?? ""} = ${dollars(total)}${line.source === "new" ? " estimated" : ""}`;
  });
  return [`${lines.length} lines, ${dollars(record.totalCents ?? 0)}.`, ...lines, record.note, record.alreadyOnCostNote, record.countedByStudioNote].filter(Boolean).join("\n");
}

/** What assembly sends the model after each arrangement: only what still needs fixing. */
function briefAssembly(output: unknown) {
  if (!output || typeof output !== "object") return "Done.";
  const record = output as {
    error?: string;
    deferred?: boolean;
    batched?: boolean;
    placed?: number;
    rejected?: { id: string; reason: string }[];
    waiting?: string[];
    check?: { overlaps?: string[]; floating?: string[] };
    note?: string;
  };
  if (record.deferred) return record.note || DEFERRED_TOOL_NOTE;
  if (record.error) return record.error;
  const lines = [`Placed ${record.placed ?? 0} pieces.`];
  for (const item of record.rejected ?? []) lines.push(`Not placed ${item.id}: ${item.reason}`);
  if (record.waiting?.length) {
    if (record.batched) {
      lines.push(`${record.waiting.length} pieces remain in upcoming batches — see <place-now> for the next batch.`);
    } else {
      lines.push(`Not placed yet: ${record.waiting.join(", ")}.`);
    }
  }
  const problems = [...(record.check?.overlaps ?? []), ...(record.check?.floating ?? [])];
  lines.push(problems.length ? `Fix: ${problems.join("; ")}.` : "No piece passes through another and nothing floats.");
  if (record.note) lines.push(`Assembler's note: ${record.note}`);
  return lines.join("\n");
}

/**
 * Assembly reads what the user wrote and the latest sheet they attached, nothing else.
 * Earlier replies and tool results are left out: the pieces are in the system prompt.
 * When continuing a standalone Assemble run across requests:
 * - For batched stands, drop old reasoning and prior arrangeParts batches (the system prompt's
 *   <already-placed> and <assembly-check> already carry exact positions), keeping only a finished
 *   inspect output if present so the final summary does not re-run inspect.
 * - For small stands, keep the slimmed trailing assistant step.
 */
function assemblyHistory(
  messages: UIMessage[],
  options: { keepContinuation?: boolean; batched?: boolean; keepFollowUp?: boolean } = {},
): UIMessage[] {
  const users = messages.filter((message) => message.role === "user");
  const withFile = users.findLast((message) => message.parts.some((part) => part.type === "file"));
  if (options.keepFollowUp) {
    // Follow-up question or targeted 3D tweak on an already-assembled stand:
    // keep user messages (with the latest attached file) plus slim assistant text replies so the model
    // has full context of prior explanations without re-sending bulky tool snapshots or reasoning traces.
    const kept: UIMessage[] = [];
    for (const message of messages) {
      if (message.role === "user") {
        const parts = message.parts.filter((part) => part.type === "text" || (part.type === "file" && message === withFile));
        if (parts.length > 0) kept.push({ ...message, parts });
      } else if (message.role === "assistant") {
        const textParts = message.parts.filter((part) => part.type === "text" && part.text.trim().length > 0);
        if (textParts.length > 0) kept.push({ ...message, parts: textParts });
      }
    }
    return kept;
  }
  // Deduplicate repeated "Assemble the stand..." retries so older failed attempts do not clutter context.
  let seenAssembleText = false;
  const dedupedUsers: UIMessage[] = [];
  for (let index = users.length - 1; index >= 0; index -= 1) {
    const message = users[index];
    const isPlainAssemble =
      message !== withFile &&
      message.parts.every((part) => part.type === "text") &&
      message.parts.map((part) => (part.type === "text" ? part.text.trim() : "")).join("") === "Assemble the stand from the priced pieces.";
    if (isPlainAssemble) {
      if (seenAssembleText) continue;
      seenAssembleText = true;
    }
    dedupedUsers.unshift({
      ...message,
      parts: message.parts.filter((part) => part.type === "text" || (part.type === "file" && message === withFile)),
    });
  }
  if (!options.keepContinuation) return dedupedUsers;
  const last = messages.at(-1);
  if (last?.role !== "assistant") return dedupedUsers;
  if (options.batched) {
    // Keep only a completed inspect result so a continuation right after inspect writes the summary instead of re-running it.
    const inspectParts = last.parts.filter(
      (part) =>
        isToolUIPart(part) &&
        part.state === "output-available" &&
        part.type === "tool-inspect" &&
        !(part.output && typeof part.output === "object" && (part.output as { deferred?: unknown }).deferred === true),
    );
    if (inspectParts.length === 0) return dedupedUsers;
    return [...dedupedUsers, slimQuoteHistory([{ ...last, parts: inspectParts }])[0]];
  }
  if (last.parts.some((part) => isToolUIPart(part) && part.state === "output-available")) {
    return [...dedupedUsers, slimQuoteHistory([last])[0]];
  }
  return dedupedUsers;
}

/** Drop designs already stored in the chat before a quote request. The saved chat is not changed. */
function slimQuoteHistory(messages: UIMessage[]): UIMessage[] {
  return messages.map((message) => ({
    ...message,
    parts: message.parts.map((part) => {
      if (!part || typeof part !== "object" || !("output" in part)) return part;
      const output = part.output;
      if (isDesignDocument(output)) return { ...part, output: { note: briefQuoteResult(output) } };
      if (!output || typeof output !== "object" || !isDesignDocument((output as { document?: unknown }).document)) return part;
      const record = output as Record<string, unknown>;
      const { document: _document, issues: _issues, ...kept } = record;
      return { ...part, output: { ...kept, note: briefQuoteResult(output) } };
    }),
  })) as UIMessage[];
}

const messageId = createIdGenerator({ prefix: "msg", size: 16 });

async function drain(stream: ReadableStream<unknown>) {
  const reader = stream.getReader();
  while (!(await reader.read()).done) {
    // Reading is what moves the reply forward; the parts are stored by the stream's callbacks.
  }
}

function readFiles(input: unknown): Record<string, string> {
  if (!input || typeof input !== "object") return {};
  return Object.fromEntries(Object.entries(input).filter((entry): entry is [string, string] => typeof entry[1] === "string" && /^[0-9a-f-]{36}\//.test(entry[1])));
}

function storedFileError(names: string[], status: 400 | 502) {
  const noun = names.length === 1 ? "file" : "files";
  return Response.json({ error: `Could not read attached ${noun} ${names.join(", ")}. Try attaching it again.` }, { status });
}

export async function POST(request: Request) {
  const body = (await request.json()) as {
    messages?: UIMessage[];
    document?: unknown;
    selection?: unknown;
    assets?: unknown;
    priceBook?: unknown;
    costing?: unknown;
    marginPercent?: number;
    projectId?: string;
    /** simulation, technical, 3d_file, or description. Pricing and Cut List treat each one differently. */
    sourceKind?: string;
    /** Active or requested skill: pricing, cut_list, assemble, check, simulation, or assistant. */
    skill?: string;
    /** True when the user explicitly clicked a skill button/toggle (bypasses auto-routing). */
    explicitSkill?: boolean;
    /** Legacy mode field, kept for backward compatibility when `skill` is omitted. */
    mode?: string;
    /** Legacy assemble flag, kept for backward compatibility when `skill` is omitted. */
    assemble?: boolean;
    provider?: string;
    model?: string;
    /** low, medium, or high. Thinking models use medium when this is missing. */
    effort?: string;
    /** Google image model. Build uses it for a simulation. Image edits use it too. */
    imageModel?: string;
    /** The chat this turn belongs to. The server stores the turn there. */
    chatId?: string;
    /** Where each attached file was uploaded, by file name. */
    files?: unknown;
    /** The drawing lives in Blender on this laptop: every change is mirrored there, and the Blender tools are on. */
    blender?: boolean;
  };
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });
  const design = readDesignBody(body.document);
  if ("error" in design) {
    return Response.json({ error: design.error }, { status: design.status });
  }
  if (!body.projectId) {
    return Response.json({ error: "This job is not open." }, { status: 404 });
  }
  const requestedSkill: SkillId = isSkillId(body.skill)
    ? body.skill
    : body.assemble === true
      ? "assemble"
      : body.mode === "image"
        ? "simulation"
        : body.mode === "price"
          ? "pricing"
          : "cut_list";
  const initialCosting = readCosting(body.costing);
  const rawMessages = body.messages ?? [];
  const hasPricedCosts =
    initialCosting.extras.length > 0 ||
    Object.keys(initialCosting.overrides).length > 0 ||
    design.document.parts.length > 0;
  const hasSimulation = rawMessages.some(
    (message) =>
      message.role === "assistant" &&
      message.parts.some((part) => isToolUIPart(part) && part.type === "tool-generateStandImage" && part.state === "output-available"),
  );
  const activeChatId = typeof body.chatId === "string" && body.chatId ? body.chatId : null;
  const activeProjectId = typeof body.projectId === "string" && body.projectId ? body.projectId : null;
  let routerUsage: { model: string; usage: TokenUsage } | null = null;
  // Run project save, shop price book, stored chat lookup, and auto-skill routing in parallel.
  const [savedWork, priceBook, storedChatMessages, skill] = await Promise.all([
    saveProjectWork(body.projectId, design.document, body.costing, gate),
    loadShopPriceBook(gate),
    activeChatId && rawMessages.length > 1
      ? loadStoredChatMessages(gate, activeChatId, body.projectId)
      : Promise.resolve<UIMessage[]>([]),
    routeSkill({
      currentSkill: requestedSkill,
      explicit: body.explicitSkill === true || body.assemble === true || body.mode === "image",
      document: design.document,
      hasPricedCosts,
      hasSimulation,
      messages: rawMessages,
      onUsage: (info) => {
        routerUsage = info;
      },
    }),
  ]);
  if (routerUsage) {
    const logged = routerUsage as { model: string; usage: TokenUsage };
    after(() =>
      recordAiRun(gate, {
        chatId: activeChatId,
        projectId: activeProjectId,
        feature: "route_skill",
        skill,
        model: logged.model,
        usage: logged.usage,
      }),
    );
  }
  if (!savedWork) {
    return Response.json({ error: "This job is not open." }, { status: 404 });
  }
  if (skill !== requestedSkill) {
    console.info(`[route-skill] ${requestedSkill} -> ${skill}`);
  }
  const requestedProvider = providerById(body.provider ?? "");
  const providerId: ProviderId = requestedProvider?.id ?? DEFAULT_STUDIO_PROVIDER;
  const modelId =
    typeof body.model === "string" && body.model.trim()
      ? body.model.trim()
      : requestedProvider?.defaultModel ?? DEFAULT_STUDIO_MODEL;
  const imageModelId = findImageModel(typeof body.imageModel === "string" ? body.imageModel : "").model;
  const effort = EFFORTS.find((item) => item === body.effort) ?? effortForSkill(skill);
  const omitTemperature = providerId === "openai" && supportsEffort(providerId, modelId);
  const resolved = resolveLanguageModel(providerId, modelId, effort);
  if ("error" in resolved) {
    return Response.json({ error: resolved.error }, { status: 503 });
  }

  let current = design.document;
  const selection = Array.isArray(body.selection)
    ? body.selection.filter((id): id is string => typeof id === "string")
    : [];
  const sourceKind: QuoteSource = body.sourceKind === "simulation" || body.sourceKind === "technical" || body.sourceKind === "3d_file" ? body.sourceKind : "description";
  const catalog = seedCatalog().map((item) => ({
    sku: item.sku,
    name: item.name,
    category: item.category,
    unit: item.unit,
    constraints: item.constraints,
  }));

  // Edits that name pieces report ids that did not exist or are locked, so the model can correct itself.
  function report(ids: string[]) {
    const known = partIds(current);
    const open = new Set(editableIds(current, ids));
    return {
      missing: ids.filter((id) => !known.has(id)),
      locked: ids.filter((id) => known.has(id) && !open.has(id)),
    };
  }

  function result(extra: Record<string, unknown> = {}) {
    return { ...extra, document: current, issues: validateDesign(current, seedCatalog(), priceBook) };
  }

  function attempt(run: () => Record<string, unknown>) {
    try {
      return run();
    } catch (error) {
      return { error: error instanceof Error ? error.message : "The change did not match the booth schema." };
    }
  }

  const hidePrices = !gate.canReadPrices;
  const assembleMode = skill === "assemble";
  const assistantMode = skill === "assistant";
  const imageMode = skill === "simulation";
  const priceMode = skill === "pricing";
  const checkMode = skill === "check";
  const buildMode = skill === "cut_list";
  // Simulation skill (or image edits) needs the Google image key.
  const imageReady = !("error" in resolveImageModel(imageModelId));
  const pastQuotes = !hidePrices && (buildMode || priceMode || assistantMode) && pastQuotesAvailable();
  // Load active client context & learned lessons in parallel alongside stored file expansion (skipped in pure 3D assembly).
  const [activeClient, activeLessons] = assembleMode
    ? [null, []]
    : await Promise.all([
        loadActiveClientContext(gate, savedWork),
        loadRelevantLessons(gate, { skill, clientId: savedWork.clientId, clientName: savedWork.clientName }),
      ]);
  // Restore server-held provider metadata (e.g. Gemini thoughtSignature) stripped from slim UI loads.
  const incomingRaw = rehydrateProviderMetadata(storedChatMessages, body.messages ?? []);
  const incomingMessages = hidePrices ? redactMessagesForPriceHidden(incomingRaw) : incomingRaw;
  // Links are read back here. The chat row keeps the slim sb:// messages in originalMessages.
  const stored = await expandStoredFiles(incomingMessages, gate);
  if (stored.failed.length > 0) return storedFileError(stored.failed, stored.status ?? 400);
  // If the job started in Simulation (no newer client upload), attach the generated simulation in memory
  // so Pricing, Cut List, Assemble 3D, and Production Check can actually see it.
  let messages = stored.messages;
  if (!imageMode) {
    const lastUserFileIdx = messages.reduce((last, message, index) => (message.role === "user" && message.parts.some((part) => part.type === "file") ? index : last), -1);
    const lastGenIdx = messages.reduce(
      (last, message, index) =>
        message.role === "assistant" &&
        message.parts.some((part) => isToolUIPart(part) && part.type === "tool-generateStandImage" && part.state === "output-available")
          ? index
          : last,
      -1,
    );
    if (lastGenIdx !== -1 && lastGenIdx > lastUserFileIdx) {
      const simUrl = await loadProjectSimulation(gate, body.projectId);
      if (simUrl) {
        const lastUserIdx = messages.findLastIndex((message) => message.role === "user");
        if (lastUserIdx !== -1) {
          const mediaType = simUrl.match(/^data:(image\/[a-z0-9.+-]+);/i)?.[1] ?? "image/png";
          messages = messages.map((message, index) =>
            index === lastUserIdx
              ? {
                  ...message,
                  parts: [{ type: "file" as const, mediaType, filename: "generated-simulation.png", url: simUrl }, ...message.parts],
                }
              : message,
          );
        }
      }
    }
  }
  const startedAt = Date.now();
  const continuationCount = readContinuationCount(messages);
  const canContinue = continuationCount < MAX_CONTINUATIONS;
  let continueTurn = false;
  const budgetReached = () => canContinue && Date.now() - startedAt >= SOFT_LIMIT_MS;
  const heavyBudgetReached = () => canContinue && Date.now() - startedAt >= HEAVY_TOOL_LIMIT_MS;
  const sectionDeferBudgetReached = () => canContinue && Date.now() - startedAt >= SECTION_DEFER_LIMIT_MS;
  const finalAssembleBudgetReached = () => canContinue && Date.now() - startedAt >= ASSEMBLE_FINAL_SOFT_LIMIT_MS;
  const workerBudgetReached = () => canContinue && Date.now() - startedAt >= WORKER_BUDGET_MS;
  const pictures = buildMode || priceMode || checkMode ? await attachedPictures(messages) : [];
  const zooms = new Map<string, string>();
  const costing = hidePrices ? stripCostingPrices(readCosting(body.costing)) : readCosting(body.costing);
  if (hidePrices) current = stripDocumentPrices(current);
  /** The costs as this reply changes them. Stored with the drawing after every step. */
  let costingNow = costing;
  // Job materials can be added during this reply, so the book is read again at each use.
  function jobBook() {
    return bookForJob(priceBook, current);
  }
  function jobRefs() {
    return dataRefs(jobBook(), applyPriceBook(seedCatalog(), priceBook));
  }
  // Lines already waiting in the cost panel. Lines suggested during this request are added as they come.
  const pending: ExtraLine[] = [...(costing.review?.suggestions ?? [])];

  function userJobText() {
    return messages
      .filter((message) => message.role === "user")
      .flatMap((message) => message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])))
      .join("\n");
  }

  function quoteSystem() {
    const costed = applyCosting(produceDesign(current, seedCatalog(), priceBook).lines, costingNow);
    const hasFiles = messages.some((message) => message.parts.some((part) => part.type === "file"));
    const prompt = quotePrompt({
      document: current,
      book: jobBook(),
      refs: jobRefs(),
      costed,
      hasFiles,
      sourceKind,
      pastQuotes,
      selection,
      jobText: userJobText(),
      pictures: pictureList(pictures),
      image: false,
      staged: true,
      client: activeClient,
      lessons: activeLessons,
    });
    return blenderMode ? `${prompt}\n\n${BLENDER_SECTION}` : prompt;
  }

  function priceSystem() {
    // The lines already stored on this job, including earlier board prices, so the model does not add them again.
    const costed = applyCosting(produceDesign(current, seedCatalog(), priceBook).lines, costingNow);
    const hasFiles = messages.some((message) => message.parts.some((part) => part.type === "file"));
    return pricePrompt({
      document: current,
      book: jobBook(),
      refs: jobRefs(),
      costed,
      hasFiles,
      sourceKind,
      pastQuotes,
      jobText: userJobText(),
      pictures: pictureList(pictures),
      client: activeClient,
      lessons: activeLessons,
    });
  }

  function checkSystem() {
    const costed = applyCosting(produceDesign(current, seedCatalog(), priceBook).lines, costingNow);
    return checkPrompt({
      document: current,
      book: jobBook(),
      refs: jobRefs(),
      costed,
      sourceKind,
      pictures: pictureList(pictures),
      client: activeClient,
      lessons: activeLessons,
    });
  }

  function assistantSystem() {
    return assistantPrompt({
      client: activeClient,
      lessons: activeLessons,
      pastQuotes,
    });
  }

  /** Once pieces exist, priced board lines would be counted again by the cutting plan. */
  function clearCutLines(): CostEdit[] {
    if (current.parts.length === 0) return [];
    const dropped = dropCutExtras(costingNow);
    costingNow = dropped.costing;
    return dropped.edits;
  }

  const blenderMode = buildMode && body.blender === true && blenderAllowed();
  /** Screenshots for the model in this reply only. The stored chat keeps a note, not the pictures. */
  const blenderShots = new Map<string, LookReply["images"]>();
  /** Show Blender the stand as it is now. Says what went wrong, or nothing. */
  async function mirror() {
    const synced = await pushToBlender(current);
    return failed(synced) ? (synced && "error" in synced ? String(synced.error) : "Blender did not update.") : synced.missing.length > 0 ? `${synced.missing.length} imported pieces are not in Blender yet; turn the Blender switch off and on to send them.` : "";
  }

  const assembleFollowUp = assembleMode && isAssembleFollowUp(current, messages);
  let pendingDeferredZones = assembleMode && !assembleFollowUp ? deferredAssembleZones(messages) : null;

  /** What assembly placed and could not place during this reply, across every arrangeParts call. */
  const assembled = {
    placed: assembleFollowUp
      ? new Set(current.parts.filter((part) => !part.locked).map((part) => part.id))
      : placedIdsFromTrailingAssembly(messages),
    rejected: new Map<string, string>(),
    rejectCounts: new Map<string, number>(),
    issuePartIds: new Set<string>(),
  };
  let inAssembleTool = false;
  function skippedAssemblyIds() {
    const skip = new Set<string>();
    for (const [id, count] of assembled.rejectCounts) {
      if (count >= 2 && !assembled.placed.has(id)) skip.add(id);
    }
    return skip;
  }
  function noteAssemblyIssues(check: { overlaps: string[]; floating: string[] }) {
    assembled.issuePartIds.clear();
    const known = partIds(current);
    for (const line of [...check.overlaps, ...check.floating]) {
      for (const match of line.matchAll(/\(([^()]+)\)/g)) {
        if (known.has(match[1])) assembled.issuePartIds.add(match[1]);
      }
    }
  }
  /** Successful production checks in this reply. The foreman runs at most twice. */
  let inspections = 0;
  const arrangeTool = tool({
    description:
      "Assembly. Put pieces at absolute positions in millimeters. x, y, z is the minimum corner. To turn a box, send its sizes in a different order. A bent board keeps its width across the curve: its line in the piece list says the two ways to send it. corner sets which corner a quarter-circle piece rounds. tilt slopes a piece seen from the front, such as a roof board on a pitch. A piece that cannot take the sizes sent is left where it was and reported. The result lists pieces that pass through each other or float.",
    inputSchema: workerArrangeSchema,
    execute: async ({ pieces }) =>
      attempt(() => {
        if (pieces.length === 0) return { error: "Send at least one piece to place." };
        const parsed: Placement[] = [];
        const invalid: { id: string; reason: string }[] = [];
        for (const raw of pieces) {
          const valid = placementSchema.safeParse(raw);
          if (valid.success) parsed.push(valid.data);
          else {
            invalid.push({
              id: typeof raw?.id === "string" && raw.id ? raw.id : "unknown",
              reason: valid.error.issues[0]?.message ?? "invalid placement",
            });
          }
        }
        const arranged = arrangeParts(current, parsed);
        const rejected = [...invalid, ...arranged.rejected];
        current = arranged.document;
        for (const id of arranged.placed) {
          assembled.placed.add(id);
          assembled.rejected.delete(id);
          assembled.rejectCounts.delete(id);
        }
        for (const item of rejected) {
          assembled.rejected.set(item.id, item.reason);
          assembled.rejectCounts.set(item.id, (assembled.rejectCounts.get(item.id) ?? 0) + 1);
        }
        const skip = skippedAssemblyIds();
        const waiting = current.parts.filter((part) => !part.locked && !assembled.placed.has(part.id) && !skip.has(part.id)).map((part) => part.id);
        const batched = ((assembleMode && !assembleFollowUp) || inAssembleTool) && assemblyBatchPlan(current).batched;
        // While assembling a large stand in batches, check only the pieces placed so far so parked unplaced pieces do not cause false clashes.
        const toCheck =
          ((assembleMode && !assembleFollowUp) || inAssembleTool) && waiting.length > 0
            ? current.parts.filter((part) => part.locked || assembled.placed.has(part.id))
            : current.parts;
        const check = checkAssembly(toCheck);
        noteAssemblyIssues(check);
        return { document: current, placed: arranged.placed.length, rejected, waiting, batched, check };
      }),
    toModelOutput: ({ output }) => ({ type: "text", value: briefAssembly(output) }),
  });
  // Replaced after the Blender wrap, and before the step gate, so assemble's own arrangeParts calls stay out of the gate.
  let arrangeForAssembly: (input: never, options: never) => Promise<unknown> = arrangeTool.execute as never;

  const tools = {
      addElements: tool({
        description:
          "Quote mode. Add the elements the workshop builds, with their size, material, and kind, from a sheet, a render, or the conversation. kind is built, letters, equipment, or rental. Dimensions are millimeters. A flat piece cut from board (panel, shelf, lip, header, plinth) has depth equal to the board thickness, the thickness printed on the sheet, otherwise the thickness of the shop's board it is cut from (listed in the system prompt). The reply includes boards: the sheets the studio will buy and what they cost. Quote those numbers exactly. Send one entry per kind of element with quantity set. The studio lays them out, so never give positions. Elements already in the job are not touched. For cut letters, set text to the characters, spaces included, instead of one box per letter. A piece cut from acrylic, foam PVC, or another listed sheet sets materialId to that sheet's id. When the sheet shows more than one unit, set item to a short name for that unit. Leave item out when the job is one unit. A box may set corners, chamfers, holes, outline, and face, as in addParts. " + SIDE_FACE + " " + OUTLINE + " " + ROUND_AND_TUBE,
        inputSchema: z.object({ elements: z.array(elementDraftSchema).min(1).max(60) }),
        execute: async ({ elements }) =>
          attempt(() => {
            const placed = placeElements(current, elements);
            current = placed.document;
            const boards = produceDesign(current, seedCatalog(), priceBook).materials
              .filter((usage) => usage.quantity > 0)
              .map((usage) => ({
                name: usage.name,
                boards: usage.quantity,
                unit: usage.unit,
                size: usage.boardSize,
                pieces: usage.pieces,
                totalCents: usage.totalCents,
              }));
            const known = new Set(bookForJob(priceBook, current).materials.map((material) => material.id));
            const unknown = [...new Set(elements.flatMap((element) => (element.materialId && !known.has(element.materialId) ? [element.materialId] : [])))];
            const edits = clearCutLines();
            return result({ ids: placed.ids, boards, ...(edits.length > 0 ? { edits } : {}), ...(unknown.length > 0 ? { unknownMaterialIds: unknown, note: "These ids are not in the shop's sheets, so those pieces were priced by material instead." } : {}) });
          }),
      }),
      priceBoards: tool({
        description:
          "Pricing mode. Price every flat piece the workshop cuts from board or sheet. Send the full list each time: this replaces the board lines already on the cost. Dimensions are millimeters. thickness is the board thickness. Material is paint, mdf, wood, laminate, metal, or glass. A piece cut from a listed sheet also sets materialId. Set item to the unit's name when the job has more than one unit, the same name every time. Leave item off when the job is one unit.",
        inputSchema: z.object({
          pieces: z
            .array(
              z.object({
                name: z.string().min(1).max(80),
                width: z.number().positive().max(50_000),
                height: z.number().positive().max(50_000),
                thickness: z.number().positive().max(50_000),
                material: partMaterialSchema,
                materialId: z.string().min(1).max(60).optional(),
                quantity: z.number().int().min(1).max(200).default(1),
                item: z.string().min(1).max(80).optional(),
              }),
            )
            .min(1)
            .max(120),
        }),
        execute: async ({ pieces }) =>
          attempt(() => {
            const priced = priceBoardPieces(current, pieces, priceBook);
            current = priced.document;
            costingNow = replaceCutExtras(costingNow, priced.extras);
            return {
              suggestions: hidePrices ? priced.extras.map((line) => ({ ...line, unitCents: 0 })) : priced.extras,
              ...(priced.groupsChanged ? { document: priced.document } : {}),
              boards: hidePrices ? priced.boards.map((board) => ({ ...board, totalCents: null })) : priced.boards,
              other: hidePrices ? priced.other.map((row) => ({ ...row, totalCents: null })) : priced.other,
              totalCents: hidePrices ? null : priced.totalCents,
              ...(priced.unpriced.length > 0 ? { unpriced: priced.unpriced } : {}),
              ...(priced.suggested?.length ? { suggested: priced.suggested } : {}),
              ...(priced.sparse?.length ? { sparse: priced.sparse } : {}),
              ...(priced.hollowBoxes?.length ? { hollowBoxes: priced.hollowBoxes } : {}),
              ...(priced.note ? { note: priced.note } : {}),
            };
          }),
        toModelOutput: ({ output }) => ({ type: "text", value: briefPriceBoards(output) }),
      }),
      suggestCosts: tool({
        description: (priceMode
          ? "Pricing mode. Suggest every other cost the job needs: hardware, finishing, printing, bought-in equipment and furniture, lighting, electrical, labor, installation, transport. Boards, sheets, edge banding, primer, and paint come from priceBoards, so leave them out; acrylic or foam pieces go in with priceBoards and materialId. "
          : "Quote mode. Suggest every other cost the job needs: hardware, finishing, printing, bought-in equipment and furniture, lighting, electrical, labor, installation, transport. The boards and sheets the elements are cut from are priced by the engine, so leave them out; acrylic or foam pieces go in with addElements and materialId. ") +
          "Use match with an id from the shop's own prices when one fits, otherwise match null with an honest estimateUsd for one unit. The lines go straight into the price; the user can change or remove any of them in the Price panel. Set item to the unit's name for print and anything that belongs to one unit. Leave item off for installation, transport, and delivery.",
        inputSchema: z.object({
          items: z
            .array(
              z.object({
                description: z.string().min(1).max(160),
                group: z.enum(QUOTE_GROUPS),
                quantity: z.number().positive(),
                unit: z.string().min(1).max(20),
                reason: z.string().max(400),
                match: z.string().nullable(),
                estimateUsd: z.number().min(0).nullable(),
                item: z.string().min(1).max(80).optional(),
              }),
            )
            .min(1)
            .max(60),
        }),
        execute: async ({ items }) =>
          attempt(() => {
            const groupsBefore = current.groups;
            const costed = applyCosting(produceDesign(current, seedCatalog(), priceBook).lines, costingNow);
            // A TV always needs its mount, cable, and player, so those are added without relying on the model.
            const known = new Set(pending.flatMap((line) => [line.description.toLowerCase(), ...(line.ref ? [line.ref] : [])]));
            const equipment = equipmentSuggestions(current, jobRefs(), costed).filter((line) => !known.has(line.description.toLowerCase()) && !(line.ref && known.has(line.ref)));
            // A sheet bought as a cost line never reaches the cutting plan, so it has to come in as pieces.
            const sheets = items.filter((item) => item.match?.startsWith("material:"));
            const named = items
              .filter((item) => !item.match?.startsWith("material:"))
              .map((item) => {
                if (!item.item) return item;
                if (!priceMode) return { ...item, item: resolveItemId(current, item.item) };
                const remembered = rememberItem(current, item.item);
                current = remembered.document;
                return { ...item, item: remembered.id };
              });
            const engine = new Set(costed.lines.filter((line) => line.origin === "design" && line.ref).map((line) => line.ref!));
            const onCost = new Set([...costed.lines.flatMap((line) => (line.ref ? [line.ref] : [])), ...pending.flatMap((line) => (line.ref ? [line.ref] : []))]);
            const fresh = resolveSuggestions(named, { refs: jobRefs(), costed, preset: [...pending, ...equipment] });
            const taken = new Set(fresh.flatMap((line) => (line.ref ? [line.ref] : [])));
            const repeats = named.filter((item) => item.match && onCost.has(item.match) && !taken.has(item.match));
            const countedByStudio = repeats.filter((item) => engine.has(item.match!)).map((item) => item.description);
            const alreadyOnCost = repeats.filter((item) => !engine.has(item.match!)).map((item) => item.description);
            const added = [...equipment, ...fresh];
            const storedAdded = hidePrices ? added.map((line) => ({ ...line, unitCents: 0 })) : added;
            pending.push(...storedAdded);
            costingNow = addExtras(costingNow, storedAdded);
            return {
              suggestions: storedAdded,
              skipped: items.length - fresh.length,
              ...(alreadyOnCost.length > 0 ? { alreadyOnCost, alreadyOnCostNote: "These match a shop price already on the cost, so they were not added. For extra work, send them again with match null, the work named, and that item's price as estimateUsd." } : {}),
              ...(countedByStudio.length > 0 ? { countedByStudio, countedByStudioNote: "The studio already counts these from the pieces. Do not add them again." } : {}),
              estimated: storedAdded.filter((line) => line.source === "new").length,
              totalCents: hidePrices ? null : storedAdded.reduce((sum, line) => sum + Math.round(line.quantity * line.unitCents), 0),
              ...(priceMode && current.groups !== groupsBefore ? { document: current } : {}),
              ...(sheets.length > 0
                ? {
                    sheetsRefused: sheets.map((item) => item.description),
                    note: priceMode
                      ? "Sheets are not cost lines. Call priceBoards with the pieces cut from them and their materialId."
                      : "Sheets are not cost lines. Add the pieces cut from them with addElements and materialId, so the cutting plan counts the boards.",
                  }
                : {}),
            };
          }),
      }),
      editCosts: tool({
        description: priceMode
          ? "Pricing mode. Change or take off lines already on the cost, by their key from <already-on-cost> or the extra:<id> of a line suggestCosts added. Set remove to take a line off. Set quantity or unitUsd to change it. When the user changes how many of something or its price, change that line instead of adding a second one. A board line changes only through priceBoards. Call priceBoards again with the full list."
          : "Quote mode. Change or take off lines already on the cost, by their key from <already-on-cost> or the extra:<id> of a line suggestCosts added. Set remove to take a line off. Set quantity or unitUsd to change it. When the user changes how many of something or its price, change that line instead of adding a second one. A line the studio counts from the pieces comes back when the pieces change, so change the pieces instead when the drawing is wrong.",
        inputSchema: z.object({
          lines: z
            .array(
              z.object({
                key: z.string().min(1).max(120),
                remove: z.boolean().optional(),
                quantity: z.number().min(0).max(1_000_000).optional(),
                unitUsd: z.number().min(0).max(1_000_000).optional(),
              }),
            )
            .min(1)
            .max(40),
        }),
        execute: async ({ lines }) =>
          attempt(() => {
            if (priceMode && lines.some((change) => isCutExtraKey(change.key))) {
              return { error: "Board lines change only through priceBoards. Call priceBoards again with the full list." };
            }
            const costed = applyCosting(produceDesign(current, seedCatalog(), priceBook).lines, costingNow);
            const edits: CostEdit[] = [];
            const missing: string[] = [];
            const done: string[] = [];
            for (const change of lines) {
              const line = costed.lines.find((candidate) => candidate.key === change.key);
              const unitUsd = hidePrices ? undefined : change.unitUsd;
              if (!line || (!change.remove && change.quantity === undefined && unitUsd === undefined)) {
                missing.push(change.key);
                continue;
              }
              edits.push({
                key: line.key,
                ...(change.remove ? { remove: true } : {}),
                ...(change.quantity !== undefined ? { quantity: change.quantity } : {}),
                ...(unitUsd !== undefined ? { unitCents: Math.round(unitUsd * 100) } : {}),
                baseQuantity: line.baseQuantity,
                baseUnitCents: hidePrices ? 0 : line.baseUnitCents,
              });
              done.push(`${line.description}: ${change.remove ? "taken off" : [change.quantity !== undefined ? `quantity ${change.quantity}` : "", unitUsd !== undefined ? `$${unitUsd} each` : ""].filter(Boolean).join(", ")}`);
            }
            costingNow = applyCostEdits(costingNow, edits);
            const removed = new Set(edits.filter((edit) => edit.remove).map((edit) => edit.key));
            for (let index = pending.length - 1; index >= 0; index -= 1) if (removed.has(extraKey(pending[index].id))) pending.splice(index, 1);
            const after = applyCosting(produceDesign(current, seedCatalog(), priceBook).lines, costingNow);
            return {
              edits,
              done,
              ...(missing.length > 0 ? { missing, missingNote: "No line on the cost has these keys, or nothing was asked to change. Use the keys from <already-on-cost> or extra:<id>." } : {}),
              subtotalCents: hidePrices ? null : after.subtotalCents,
            };
          }),
      }),
      findPastQuotes: tool({
        description: "Quote mode. Search the studio's past proformas for jobs like this one. Give a few words: client, kind of piece, main materials. Returns up to six past jobs with the PI number, date, client, job name, sizes, materials, and the price the client paid before VAT. Use them only to check your estimate. Read a job's note when it has one: a package price covers more than that job.",
        inputSchema: z.object({ query: z.string().min(2).max(200) }),
        execute: async ({ query }) => {
          if (hidePrices) return { jobs: [], note: "Past quotation prices are available to admins and managers only." };
          const jobs = searchPastJobs(query);
          return jobs.length > 0 ? { jobs } : { jobs, note: "No similar past job." };
        },
      }),
      lookupClient: tool({
        description:
          "Look up clients in the studio database. Searches by client name, contact name, phone number, email, or location/spot/notes. Pass an empty string to list all clients. Returns each matched client's default margin %, contacts (name, role, phone, email), saved locations with spot sizes (width/height/depth in mm), site notes, location photo counts, recent chats, and issued quotations.",
        inputSchema: z.object({
          query: z.string().max(160).default("").describe("Client name, contact name, phone, email, or location/place. Empty string lists all clients."),
          clientId: z.string().max(80).optional().describe("Optional exact client UUID if already known."),
        }),
        execute: async ({ query, clientId }) => {
          const found = await lookupClients(gate, { query, clientId });
          if (found.clients.length === 0) {
            return {
              totalClients: found.totalClients,
              clients: [],
              note: found.totalClients === 0 ? "No clients are saved in the database yet." : `No client matched "${query}". Try a shorter keyword or an empty query to list all ${found.totalClients} clients.`,
            };
          }
          return found;
        },
      }),
      searchPastChats: tool({
        description:
          "Search older studio chats and issued quotations in the database by keyword and/or client name. Returns matching chat titles, snippets, dates, and chatIds (which you can open with readPastChat) plus matching quotations.",
        inputSchema: z.object({
          query: z.string().max(200).default("").describe("Keywords to search (e.g. stand type, material, issue, client, PI number). Empty string returns most recent chats."),
          clientName: z.string().max(120).optional().describe("Optional exact client name to filter by."),
          limit: z.number().int().min(1).max(16).optional(),
        }),
        execute: async ({ query, clientName, limit }) => {
          const result = await searchPastChats(gate, {
            query,
            clientName,
            excludeChatId: typeof body.chatId === "string" ? body.chatId : undefined,
            limit,
          });
          if (result.chats.length === 0 && result.quotations.length === 0) {
            return { ...result, note: "No matching past chats or quotations found." };
          }
          return result;
        },
      }),
      readPastChat: tool({
        description:
          "Read a compact transcript and final cost/quotation summary of a specific past chat by its chatId (from searchPastChats or lookupClient). Use this to inspect past mistakes, corrections, dimensions, or pricing decisions.",
        inputSchema: z.object({
          chatId: z.string().min(1).max(80),
        }),
        execute: async ({ chatId }) => {
          const digest = await readPastChat(gate, chatId);
          if (!digest) return { error: "Could not find or open that past chat." };
          return digest;
        },
      }),
      saveLesson: tool({
        description:
          "Save a reusable workshop rule or client preference into the studio's permanent memory (active immediately). Call this ONLY when the user explicitly tells you to remember a rule/preference or corrects a clear reusable mistake for future jobs. Never save one-off measurements for a single job.",
        inputSchema: z.object({
          scope: z.enum(LESSON_SCOPES).describe("'shop' for a general workshop rule, or 'client' for a rule specific to one client."),
          category: z.enum(LESSON_CATEGORIES).describe("Which part of the workflow this lesson applies to."),
          clientName: z.string().max(120).optional().describe("Required when scope is 'client'."),
          mistake: z.string().max(400).optional().describe("Short summary of what went wrong before (if applicable)."),
          rule: z.string().min(6).max(500).describe("Clear, concise actionable rule to follow in future jobs."),
        }),
        execute: async ({ scope, category, clientName, mistake, rule }) => {
          const resolvedClientName = scope === "client" ? clientName?.trim() || savedWork.clientName : "";
          const resolvedClientId =
            scope === "client" && (!clientName?.trim() || clientName.trim().toLowerCase() === savedWork.clientName.toLowerCase())
              ? savedWork.clientId
              : null;
          const saved = await saveLessonRecord(gate, {
            scope,
            clientId: resolvedClientId,
            clientName: resolvedClientName,
            category,
            mistake,
            rule,
            status: "active",
            source: "chat_tool",
            sourceChatId: typeof body.chatId === "string" ? body.chatId : null,
          });
          if (!saved.ok) return { error: saved.error };
          return {
            saved: true,
            duplicate: Boolean(saved.duplicate),
            lesson: {
              id: saved.lesson.id,
              scope: saved.lesson.scope,
              category: saved.lesson.category,
              clientName: saved.lesson.clientName,
              rule: saved.lesson.rule,
            },
          };
        },
      }),
      groupSections: tool({
        description:
          "Quote mode. Rename an item on the client quotation, or move pieces between items. The quotation builds itself, so call this only when the user asked for one of those. Do not send prices.",
        inputSchema: z.object({
          items: z
            .array(
              z.object({
                itemId: z.string().min(1).max(80),
                title: z.string().min(1).max(120).optional(),
                partIds: z.array(z.string()).max(80).optional(),
              }),
            )
            .max(20)
            .optional(),
        }),
        execute: async ({ items }) => {
          if (items && items.length > 0) current = applyItemEdits(current, items);
          const costed = applyCosting(produceDesign(current, seedCatalog(), priceBook).lines, costingNow);
          const margin = typeof body.marginPercent === "number" ? body.marginPercent : 20;
          // A rename lands on the item itself, so an older typed name must not win over it.
          const previous = costingNow.sections.map((section) => {
            const edit = items?.find((item) => resolveItemId(current, item.itemId) === section.itemId);
            return edit?.title ? { ...section, title: edit.title, titleEdited: false } : section;
          });
          const grouped = buildSections(current, costed.lines, margin, costingNow.quote, previous);
          costingNow = { ...costingNow, sections: grouped };
          const visibleSections = hidePrices
            ? grouped.map((section) => ({ ...section, sellCents: 0, allocations: section.allocations.map((a) => ({ ...a, cents: 0 })) }))
            : grouped;
          return { sections: visibleSections, count: visibleSections.length, ...(items && items.length > 0 ? { document: current } : {}) };
        },
      }),
      nameItems: tool({
        description: "Pricing mode. Rename an item. item is the item's current name or id. title is the new name. Call this only when the user asked to rename an item.",
        inputSchema: z.object({
          items: z.array(z.object({ item: z.string().min(1).max(80), title: z.string().min(1).max(80) })).min(1).max(20),
        }),
        execute: async ({ items }) => {
          current = applyItemEdits(current, items.map((row) => ({ itemId: row.item, title: row.title })));
          const costed = applyCosting(produceDesign(current, seedCatalog(), priceBook).lines, costingNow);
          const margin = typeof body.marginPercent === "number" ? body.marginPercent : 20;
          const previous = costingNow.sections.map((section) => {
            const edit = items.find((item) => resolveItemId(current, item.item) === section.itemId);
            return edit ? { ...section, title: edit.title, titleEdited: false } : section;
          });
          const grouped = buildSections(current, costed.lines, margin, costingNow.quote, previous);
          costingNow = { ...costingNow, sections: grouped };
          const visibleSections = hidePrices
            ? grouped.map((section) => ({ ...section, sellCents: 0, allocations: section.allocations.map((a) => ({ ...a, cents: 0 })) }))
            : grouped;
          return { document: current, sections: visibleSections, count: visibleSections.length };
        },
        toModelOutput: ({ output }) => ({
          type: "text",
          value: output && typeof output === "object" && "count" in output ? `Renamed. ${String((output as { count: unknown }).count)} rows.` : "Renamed.",
        }),
      }),
      getDesign: tool({
        description: "Read the current booth document.",
        inputSchema: z.object({}),
        execute: async () => current satisfies DesignDocument,
      }),
      listCatalog: tool({
        description: "List booth components and their manufacturing limits. Prices are not included.",
        inputSchema: z.object({}),
        execute: async () => catalog,
      }),
      listTemplates: tool({
        description: "List the stand templates with the parameters each one accepts.",
        inputSchema: z.object({}),
        execute: async () => templateCatalog(),
      }),
      addParts: tool({
        description:
          "Add new pieces (boxes, cylinders, tubes, and cut letters) without touching the pieces already drawn. Dimensions are millimeters. A box may include corners to round its front face, or chamfers to cut a corner straight. A chamfer corner is { x, y }: x along the top or bottom, y along the side. A sloping top is a chamfer across the whole width, not a radius. A box may include holes, openings cut through its front face ({ x, y, width, height, corners }, from its bottom-left corner; y 0 is open at the bottom), for rings, arches, and windows. Set face 'top' or 'side' to put the corners, cuts, and openings on the face seen from above or from the right instead. " + SIDE_FACE + " " + OUTLINE + " " + ROUND_AND_TUBE + " A curved panel sets curve { thickness, toward }: width is the straight distance between its ends and depth how far it bows. Cut letters use shape letters and a label with the exact characters, spaces included. Use this for any addition.",
        inputSchema: z.object({ parts: z.array(partDraftSchema).min(1) }),
        execute: async ({ parts }) =>
          attempt(() => {
            const added = addParts(current, parts);
            current = added.document;
            const byId = new Map(current.parts.map((part) => [part.id, part]));
            const changed = added.ids.slice(0, 40).flatMap((id) => {
              const part = byId.get(id);
              return part ? [describePart(part)] : [];
            });
            const edits = clearCutLines();
            return result({ ids: added.ids, changed, ...(edits.length > 0 ? { edits } : {}) });
          }),
      }),
      updateParts: tool({
        description:
          "Change named pieces by id. Send only the fields to change, such as height, color, material, name, rotation, position, corners, chamfers, holes, shape, or label. Locked pieces are skipped. Rotation is degrees about the vertical axis around the piece's center. tilt slopes a piece about its front-to-back axis around its center, counterclockwise seen from the front, for a roof board on a pitch or an angled panel: the piece keeps its true sizes, so never use a bigger or chamfered box for a sloping board. corners rounds a box's front face: topLeft, topRight, bottomLeft, bottomRight, in millimeters. chamfers cuts a corner in a straight line: { x, y } in millimeters, x along the top or bottom and y along the side. A sloping edge is a chamfer across the whole width, not a radius. Send the whole chamfers object. holes replaces every opening on a box; send [] to fill them in. face picks which face carries the corners, cuts, and openings: front, top (seen from above), or side (seen from the right). " + SIDE_FACE + " " + OUTLINE + " " + ROUND_AND_TUBE + " Changing a path or round replaces it whole. curve { thickness, axis, toward, corner } bends the board across its width: axis height (default) shows the curve from above, axis depth from the front, and corner makes it a quarter circle rounding that corner. curve null makes it flat again. Reordering a bent board's sizes turns it and keeps its bend. shape letters with a label turns a piece into cut letters.",
        inputSchema: z.object({ ids: z.array(z.string()).min(1), changes: partChangesSchema }),
        execute: async ({ ids, changes }) =>
          attempt(() => {
            const before = current;
            const problems = report(ids);
            current = updateParts(current, ids, changes);
            return result({ ...problems, ...changeReport(before, current, ids, changes) });
          }),
      }),
      moveParts: tool({
        description: "Move named pieces by an offset in millimeters. +X is right, +Y is up, +Z is toward the viewer. Locked pieces are skipped.",
        inputSchema: z.object({
          ids: z.array(z.string()).min(1),
          x: z.number().optional(),
          y: z.number().optional(),
          z: z.number().optional(),
        }),
        execute: async ({ ids, x, y, z: dz }) =>
          attempt(() => {
            const before = current;
            const problems = report(ids);
            current = moveParts(current, ids, { x, y, z: dz });
            return result({ ...problems, ...changeReport(before, current, ids) });
          }),
      }),
      arrangeParts: arrangeTool,
      assembleSections: tool({
        description:
          "Parallel assembly for large stands. Assign each sectionId from <booth-sections> its exact non-overlapping millimeter zone (x, y, z, width, height, depth). All sections are then assembled in parallel inside their zones and checked together.",
        inputSchema: assembleZonesSchema,
        execute: async ({ zones }, { abortSignal }) => {
          if (current.parts.length === 0) return { error: "There are no pieces to assemble yet." };
          if (zones.length === 0) return { error: "Send at least one section zone." };
          if (sectionDeferBudgetReached()) {
            continueTurn = true;
            return { deferred: true, note: DEFERRED_TOOL_NOTE };
          }
          pendingDeferredZones = null;
          const sections = buildAssemblySections(current);
          const skip = skippedAssemblyIds();
          const zoneById = new Map(zones.map((zone) => [zone.sectionId, zone]));
          const workItems = sections
            .map((section) => {
              const zone = zoneById.get(section.id);
              const pendingParts = section.parts.filter((part) => !assembled.placed.has(part.id) && !skip.has(part.id));
              return zone && pendingParts.length > 0 ? { section, zone, pendingParts } : null;
            })
            .filter((item): item is NonNullable<typeof item> => item !== null);
          if (workItems.length === 0) {
            return { error: "No unplaced section matched the sectionIds sent. Use the exact sectionId values from <booth-sections>." };
          }
          // Always use the exact model chosen in the chat. Step 1 already read the photos at the user's
          // chosen effort and planned exact millimeter zones, so parallel workers run text-only at low
          // effort on the same model for fast coordinate placement.
          const workerModelId = modelId;
          const workerResolved = resolveLanguageModel(providerId, workerModelId, "low");
          const workerModel = "error" in workerResolved ? resolved.model : workerResolved.model;
          const workerOptions =
            "error" in workerResolved
              ? "providerOptions" in resolved
                ? { providerOptions: resolved.providerOptions }
                : {}
              : "providerOptions" in workerResolved
                ? { providerOptions: workerResolved.providerOptions }
                : {};
          const briefText = messages
            .filter((message) => message.role === "user")
            .flatMap((message) => message.parts.flatMap((part) => (part.type === "text" ? [part.text.trim()] : [])))
            .filter((text) => text && !/^assemble the stand/i.test(text))
            .slice(0, 4)
            .join("\n")
            .slice(0, 1500);
          const workerMessages = [
            {
              role: "user" as const,
              content: [
                briefText ? `Job brief:\n${briefText}` : "",
                "Place EVERY piece listed in <place-now> inside <your-zone> by calling arrangeParts once right now. Include every single piece id from <place-now>.",
              ]
                .filter(Boolean)
                .join("\n\n"),
            },
          ];
          const projectId = body.projectId;
          const workerErrors: string[] = [];
          let workerTokens: TokenCounts = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
          let sectionsDone = 0;
          let nextIndex = 0;
          const parallelStart = Date.now();
          console.info(
            `[assembleSections] start ${workItems.length} sections (${workItems.reduce((s, w) => s + w.pendingParts.length, 0)} pieces, model ${providerId}/${workerModelId} low-effort, concurrency ${Math.min(PARALLEL_SECTION_CONCURRENCY, workItems.length)})`,
          );

          function commitBatchPlacements(pieces: Placement[]) {
            if (pieces.length === 0) return;
            const arranged = arrangeParts(current, pieces);
            current = arranged.document;
            for (const id of arranged.placed) {
              assembled.placed.add(id);
              assembled.rejected.delete(id);
              assembled.rejectCounts.delete(id);
            }
            for (const item of arranged.rejected) {
              assembled.rejected.set(item.id, item.reason);
              assembled.rejectCounts.set(item.id, (assembled.rejectCounts.get(item.id) ?? 0) + 1);
            }
            if (projectId) void saveProjectWork(projectId, current, costingNow, gate ?? undefined);
          }

          async function runWorker() {
            while (true) {
              const index = nextIndex;
              if (index >= workItems.length) return;
              nextIndex += 1;
              if (abortSignal?.aborted || workerBudgetReached()) return;
              const { section, zone, pendingParts } = workItems[index];
              let sectionDoc = current;
              const localPlacedIds = new Set<string>(
                section.parts.filter((part) => assembled.placed.has(part.id)).map((part) => part.id),
              );
              const totalBatches = Math.ceil(pendingParts.length / MAX_BATCH_PIECES);
              let finishedAllBatches = true;

              for (let batchIndex = 0; batchIndex < totalBatches; batchIndex += 1) {
                if (abortSignal?.aborted || workerBudgetReached()) {
                  finishedAllBatches = false;
                  break;
                }
                const batchStart = Date.now();
                const batchParts = pendingParts.slice(batchIndex * MAX_BATCH_PIECES, (batchIndex + 1) * MAX_BATCH_PIECES);
                const placedInSection = sectionDoc.parts.filter((part) => localPlacedIds.has(part.id));
                const batchAllowed = new Set(batchParts.map((part) => part.id));
                const batchValid: Placement[] = [];
                let batchRejected = 0;
                try {
                  const sub = await withCallTimeout(
                    (signal) =>
                      generateText({
                        model: workerModel,
                        system: sectionWorkerPrompt(sectionDoc, section, zone, zones, {
                          batchParts,
                          batchIndex: batchIndex + 1,
                          totalBatches,
                          placedInSection,
                          placedIds: localPlacedIds,
                        }),
                        ...workerOptions,
                        messages: workerMessages,
                        tools: {
                          arrangeParts: tool({
                            description: arrangeTool.description,
                            inputSchema: workerArrangeSchema,
                            execute: async ({ pieces }) => {
                              const parsed: Placement[] = [];
                              for (const raw of pieces) {
                                const valid = placementSchema.safeParse(raw);
                                if (valid.success && (batchAllowed.has(valid.data.id) || localPlacedIds.has(valid.data.id))) {
                                  parsed.push(valid.data);
                                }
                              }
                              const arranged = arrangeParts(sectionDoc, parsed);
                              sectionDoc = arranged.document;
                              batchRejected += arranged.rejected.length;
                              const rejectedIds = new Set(arranged.rejected.map((item) => item.id));
                              for (const piece of parsed) {
                                if (!rejectedIds.has(piece.id)) batchValid.push(piece);
                              }
                              for (const id of arranged.placed) localPlacedIds.add(id);
                              return { placed: arranged.placed.length, rejected: arranged.rejected };
                            },
                            toModelOutput: ({ output }) => ({ type: "text", value: briefAssembly(output) }),
                          }),
                        },
                        ...(omitTemperature ? {} : { temperature: 0 }),
                        maxRetries: 0,
                        stopWhen: stepCountIs(1),
                        abortSignal: signal,
                      }),
                    WORKER_CALL_TIMEOUT_MS,
                    abortSignal,
                  );
                  workerTokens = addTokenCounts(workerTokens, extractTokenCounts(sub.usage));
                  commitBatchPlacements(batchValid);
                  console.info(
                    `[assembleSections] ${section.id} batch ${batchIndex + 1}/${totalBatches}: placed ${batchValid.length}/${batchParts.length}${batchRejected ? ` (${batchRejected} rejected)` : ""} in ${((Date.now() - batchStart) / 1000).toFixed(1)}s`,
                  );
                } catch (error) {
                  commitBatchPlacements(batchValid);
                  finishedAllBatches = false;
                  const reason = error instanceof Error ? error.message : "worker failed";
                  console.warn(`[assembleSections] ${section.id} batch ${batchIndex + 1}/${totalBatches} failed: ${reason}`);
                  workerErrors.push(`${section.title}: ${reason}`);
                  break;
                }
              }
              if (finishedAllBatches) sectionsDone += 1;
            }
          }

          await Promise.all(
            Array.from({ length: Math.min(PARALLEL_SECTION_CONCURRENCY, workItems.length) }, () => runWorker()),
          );

          if (blenderMode && assembled.placed.size > 0) await mirror();
          console.info(
            `[assembleSections] done ${assembled.placed.size}/${current.parts.filter((p) => !p.locked).length} pieces (${sectionsDone}/${workItems.length} sections) in ${((Date.now() - parallelStart) / 1000).toFixed(1)}s`,
          );

          const skipAfter = skippedAssemblyIds();
          const waiting = current.parts
            .filter((part) => !part.locked && !assembled.placed.has(part.id) && !skipAfter.has(part.id))
            .map((part) => part.id);
          if (waiting.length > 0 && workerBudgetReached()) continueTurn = true;
          const toCheck =
            waiting.length > 0
              ? current.parts.filter((part) => part.locked || assembled.placed.has(part.id))
              : current.parts;
          const check = checkAssembly(toCheck);
          noteAssemblyIssues(check);
          const workerUsage = countsToTokenUsage(workerTokens);
          const spend = spendFor(providerId, workerModelId, workerUsage);
          await recordAiRun(gate, {
            noteId: spend?.id,
            chatId: activeChatId,
            projectId: activeProjectId,
            feature: "assemble",
            skill,
            provider: providerId,
            model: workerModelId,
            usage: workerUsage,
          });
          const note = [
            `Assembled ${sectionsDone} of ${workItems.length} sections in parallel.`,
            workerErrors.length ? `Worker notes: ${workerErrors.join("; ")}` : "",
            sectionsDone === 0 && assembled.placed.size === 0 && workerErrors.length > 0
              ? "All section workers failed; stop and report the error to the user instead of retrying immediately."
              : "",
          ]
            .filter(Boolean)
            .join(" ");
          return {
            document: current,
            placed: assembled.placed.size,
            placedIds: [...assembled.placed],
            rejected: [...assembled.rejected].map(([id, reason]) => ({ id, reason })),
            waiting,
            check,
            note,
            ...(spend ? { spend } : {}),
          };
        },
        toModelOutput: ({ output }) => ({ type: "text", value: briefAssembly(output) }),
      }),
      assemble: tool({
        description:
          "Put the pieces together into the stand, from the attached picture and the conversation. Nothing is added, removed, or resized. Call it when the user asks to assemble, to see the stand built, or to fix how pieces sit, after the pieces exist. Send request only to say what to fix when the user's message does not say it, such as which pieces still float.",
        inputSchema: z.object({ request: z.string().max(600).optional() }),
        execute: async ({ request: ask }, { abortSignal }) => {
          if (current.parts.length === 0) return { error: "There are no pieces to assemble yet." };
          if (heavyBudgetReached()) {
            continueTurn = true;
            return { deferred: true, note: DEFERRED_TOOL_NOTE };
          }
          const plan = assemblyBatchPlan(current);
          const continuingBatch = assembled.placed.size > 0 && current.parts.some((part) => !part.locked && !assembled.placed.has(part.id));
          if (!continuingBatch) {
            assembled.placed.clear();
            assembled.rejectCounts.clear();
          }
          assembled.rejected.clear();
          assembled.issuePartIds.clear();
          const history = assemblyHistory(messages);
          if (ask) history.push({ id: "assemble-request", role: "user", parts: [{ type: "text", text: ask }] });
          inAssembleTool = true;
          let sub;
          try {
            sub = await generateText({
              model: resolved.model,
              system: assemblePrompt(current, { placedIds: assembled.placed, skipIds: skippedAssemblyIds(), issuePartIds: assembled.issuePartIds }),
              ...("providerOptions" in resolved ? { providerOptions: resolved.providerOptions } : {}),
              messages: await convertToModelMessages(history),
              tools: {
                arrangeParts: tool({
                  description: arrangeTool.description,
                  inputSchema: workerArrangeSchema,
                  execute: (input, options) => arrangeForAssembly(input as never, options as never),
                  toModelOutput: ({ output }) => ({ type: "text", value: briefAssembly(output) }),
                }),
              },
              ...(plan.batched
                ? {
                    prepareStep: () => {
                      const skipIds = skippedAssemblyIds();
                      const batch = nextAssemblyBatch(current, assembled.placed, skipIds);
                      const check = !batch ? checkAssembly(current.parts) : undefined;
                      if (check) noteAssemblyIssues(check);
                      return {
                        instructions: assemblePrompt(current, {
                          placedIds: assembled.placed,
                          skipIds,
                          issuePartIds: assembled.issuePartIds,
                          ...(check ? { check } : {}),
                        }),
                      };
                    },
                  }
                : {}),
              ...(omitTemperature ? {} : { temperature: 0 }),
              stopWhen: [
                stepCountIs(plan.batched ? Math.min(24, Math.max(6, plan.totalBatches + 4)) : 4),
                ({ steps }) => {
                  if (budgetReached()) {
                    continueTurn = true;
                    return true;
                  }
                  // On Vercel Hobby, give every large-stand batch its own fresh 300s request instead of stacking batches.
                  if (!LOCAL && canContinue && plan.batched && steps.length >= 1) {
                    continueTurn = true;
                    return true;
                  }
                  return false;
                },
              ],
              abortSignal,
            });
          } finally {
            inAssembleTool = false;
          }
          const waiting = current.parts.filter((part) => !part.locked && !assembled.placed.has(part.id) && !assembled.rejected.has(part.id)).map((part) => part.id);
          const toCheck =
            waiting.length > 0
              ? current.parts.filter((part) => part.locked || assembled.placed.has(part.id))
              : current.parts;
          const spend = spendFor(providerId, modelId, sub.usage);
          await recordAiRun(gate, {
            noteId: spend?.id,
            chatId: activeChatId,
            projectId: activeProjectId,
            feature: "assemble",
            skill,
            provider: providerId,
            model: modelId,
            usage: sub.usage,
          });
          const rawNote = sub.text.trim().slice(0, 1200);
          const pausedNote =
            waiting.length > 0 && continueTurn
              ? [rawNote, `${assembled.placed.size} pieces placed so far; ${waiting.length} remaining. Call assemble again on the next step to place the rest.`].filter(Boolean).join(" ")
              : rawNote;
          return {
            document: current,
            placed: assembled.placed.size,
            placedIds: [...assembled.placed],
            rejected: [...assembled.rejected].map(([id, reason]) => ({ id, reason })),
            waiting,
            check: checkAssembly(toCheck),
            note: pausedNote,
            steps: sub.steps.length,
            ...(spend ? { spend } : {}),
          };
        },
        toModelOutput: ({ output }) => ({ type: "text", value: briefAssembly(output) }),
      }),
      askUser: tool({
        description:
          "Ask the user up to six questions and wait for the answers. Each question has two to six short options, most likely first, and that one's label ends with \"(recommended)\". The user can pick options or type their own answer. Use it whenever a missing fact changes the pieces or the price, instead of asking in the reply.",
        inputSchema: z.object({
          questions: z
            .array(
              z.object({
                id: z.string().min(1).max(40),
                prompt: z.string().min(3).max(300),
                options: z.array(z.object({ id: z.string().min(1).max(40), label: z.string().min(1).max(120) })).min(2).max(6),
                allowMultiple: z.boolean().optional(),
              }),
            )
            .min(1)
            .max(6),
        }),
        outputSchema: z.object({
          answers: z.array(z.object({ id: z.string(), selected: z.array(z.string()), custom: z.string().optional() })),
          skipped: z.boolean().optional(),
          note: z.string().optional(),
        }),
      }),
      removeParts: tool({
        description: "Delete named pieces by id. Locked pieces are skipped.",
        inputSchema: z.object({ ids: z.array(z.string()).min(1) }),
        execute: async ({ ids }) =>
          attempt(() => {
            const before = current;
            const problems = report(ids);
            current = removeParts(current, ids);
            const names = new Map(before.parts.map((part) => [part.id, part.name]));
            const remaining = partIds(current);
            const removed = ids.filter((id) => names.has(id) && !remaining.has(id)).map((id) => `${id} "${names.get(id)}"`);
            return result({ ...problems, removed });
          }),
      }),
      applyTemplate: tool({
        description:
          "Start from a template. Use mode replace to start a new canvas, or add to place a group of pieces beside what is drawn. Booth templates always replace the canvas. Unknown values fall back to the template defaults and out-of-range values are clamped.",
        inputSchema: z.object({
          templateId: z.string(),
          values: z.record(z.string(), z.number()).optional(),
          mode: z.enum(["replace", "add"]).optional(),
        }),
        execute: async ({ templateId, values, mode }) =>
          attempt(() => {
            const template = getTemplate(templateId);
            if (!template) return { error: `No template named ${templateId}. Call listTemplates.` };
            const built = applyTemplate(current, template, values ?? {}, mode ?? "replace");
            current = built.document;
            const edits = clearCutLines();
            return result({ ids: built.ids, ...(edits.length > 0 ? { edits } : {}) });
          }),
      }),
      applyDesignPatch: tool({
        description:
          "Replace whole parts of the scene at once. Use it for a modular booth (walls with bays and features, parts as an empty array), to redraw a scene from a drawing, or to clear everything. Dimensions are millimeters. For edits to pieces that already exist, use updateParts, moveParts, addParts, and removeParts instead, because this tool replaces any list you send.",
        inputSchema: designPatchSchema,
        execute: async (patch) =>
          attempt(() => {
            if (buildMode && patch.parts && patch.parts.length > 0) {
              return { error: "Here pieces are added with addElements and changed with updateParts, moveParts, and removeParts, so nothing already drawn is lost. Use this tool only for a modular booth frame (walls and features) or with parts [] to clear everything." };
            }
            current = applyDesignPatch(current, patch);
            const edits = clearCutLines();
            return result(edits.length > 0 ? { edits } : {});
          }),
      }),
      generateStandImage: tool({
        description:
          "Generate one photoreal simulation of the stand, or edit the current one. For a new picture, describe the pieces, materials, colors, and graphics from the job. For an edit, describe only the change. When the user selected an area or uploaded artwork, say to change that area of the same picture and to leave the rest identical. The camera, light, and hall are added for you. Call this once per picture.",
        inputSchema: z.object({
          description: z.string().min(20).max(4000),
        }),
        execute: async ({ description }) => {
          const generated = await generateStandSimulation(imageModelId, description, editFromMessages(messages));
          if (!("error" in generated)) {
            await recordAiRun(gate, {
              noteId: generated.spend?.id,
              chatId: activeChatId,
              projectId: activeProjectId,
              feature: "simulation",
              skill,
              model: generated.modelId,
              usage: generated.usage,
              images: 1,
              costMills: generated.spend?.mills,
            });
            return {
              mediaType: generated.mediaType,
              image: generated.image,
              ...(generated.spend ? { spend: generated.spend } : {}),
            };
          }
          return generated;
        },
        toModelOutput: ({ output }) => ({
          type: "text",
          value:
            output && typeof output === "object" && "error" in output && output.error
              ? `Image generation failed: ${output.error}`
              : "The simulation image was generated and is shown to the user. Do not repeat the image prompt.",
        }),
      }),
      blenderPython: tool({
        description:
          "Blender mode. Run Python inside the Blender drawing on the studio laptop, for freeform and decorative work the piece tools cannot make. Tag every object you create with proink.tag. Afterwards the studio reads the drawing back, so moved, turned, and new objects are priced. Returns what the code printed, or the error.",
        inputSchema: z.object({
          purpose: z.string().min(3).max(200),
          code: z.string().min(1).max(20_000),
        }),
        execute: async ({ code }) => {
          if (!blenderMode) return { error: "Blender is not linked. Ask the user to open Blender and turn on the Blender link in the 3D view." };
          const ran = await runInBlender(code);
          if (failed(ran) && !("output" in ran)) return { error: "error" in ran ? ran.error : "Blender did not answer." };
          const pulled = await pullFromBlender(current);
          if (!failed(pulled) && !pulled.empty) current = pulled.document;
          const edits = clearCutLines();
          return result({
            ran: ran.ok,
            printed: "output" in ran ? String(ran.output).slice(-4000) : "",
            ...(ran.ok ? {} : { error: String((ran as { error?: string }).error ?? "The code failed.").slice(-3000) }),
            notes: failed(pulled) ? [String(pulled.error)] : pulled.notes,
            ...(edits.length > 0 ? { edits } : {}),
          });
        },
      }),
      blenderLook: tool({
        description: "Blender mode. See the drawing in Blender: front, side (from the right), top, and a three-quarter view. Use it to check a new or complicated shape against the client's reference before answering.",
        inputSchema: z.object({ views: z.array(z.enum(["front", "side", "top", "iso"])).min(1).max(4) }),
        execute: async ({ views }, { toolCallId }) => {
          if (!blenderMode) return { error: "Blender is not linked." };
          const shot = await lookInBlender(views);
          if (failed(shot)) return { error: "error" in shot ? shot.error : "Blender did not answer." };
          blenderShots.set(toolCallId, shot.images);
          return { views: shot.images.map((image) => image.view) };
        },
        toModelOutput: ({ toolCallId, output }) => {
          const images = blenderShots.get(toolCallId);
          if (!images?.length) {
            const error = output && typeof output === "object" && "error" in output ? String(output.error) : "";
            return { type: "text", value: error ? `No screenshots: ${error}` : "These screenshots were shown earlier. Look again to see the drawing as it is now." };
          }
          return {
            type: "content",
            value: [
              { type: "text", text: `Blender drawing: ${images.map((image) => image.view).join(", ")}. Front looks from the viewer, side from the right, top from above.` },
              ...images.map((image) => ({ type: "file" as const, data: { type: "data" as const, data: image.png }, mediaType: "image/png" })),
            ],
          };
        },
      }),
      zoomFile: tool({
        description: "See part of an attached picture at full resolution, to read a small detail: an edge, a corner, a label, a written size, a row of shelves. The region is in fractions of the picture from its top-left corner: x 0.5, y 0, width 0.5, height 0.5 is the top-right quarter.",
        inputSchema: z.object({
          picture: z.number().int().min(1).describe("The picture's number from the list."),
          x: z.number().min(0).max(1),
          y: z.number().min(0).max(1),
          width: z.number().min(0.02).max(1),
          height: z.number().min(0.02).max(1),
          lookingFor: z.string().max(200).describe("What you want to read there."),
        }),
        execute: async ({ picture, x, y, width, height }, { toolCallId }) => {
          const found = pictures.find((item) => item.number === picture);
          if (!found) return { error: `There is no picture ${picture}. The pictures are numbered 1 to ${pictures.length}.` };
          const zoom = await zoomPicture(found, { x, y, width, height });
          zooms.set(toolCallId, zoom.png);
          return { picture, name: found.name, pixels: zoom.region };
        },
        toModelOutput: ({ toolCallId, output }) => {
          const png = zooms.get(toolCallId);
          if (!png) {
            const error = output && typeof output === "object" && "error" in output ? String(output.error) : "";
            return { type: "text", value: error || "This zoom was shown earlier. Zoom again to see it." };
          }
          const record = output as { name: string; pixels: { left: number; top: number; width: number; height: number } };
          return {
            type: "content",
            value: [
              { type: "text", text: `${record.name}, pixels ${record.pixels.left}, ${record.pixels.top} to ${record.pixels.left + record.pixels.width}, ${record.pixels.top + record.pixels.height}, enlarged.` },
              { type: "file" as const, data: { type: "data" as const, data: png }, mediaType: "image/png" },
            ],
          };
        },
      }),
      inspect: tool({
        description:
          "Run the production check. The workshop foreman looks at the finished job and returns findings and questions. Call it after pieces were added, removed, resized, or assembled. No input is required. focus is an optional short note on what to look at.",
        inputSchema: z.object({ focus: z.string().max(300).optional() }),
        execute: async ({ focus }, { abortSignal }) => {
          if (current.parts.length === 0) return { error: "There are no pieces to check yet." };
          if (inspections >= 2) return { error: "The production check already ran twice in this reply. Report the open findings." };
          if (continueTurn || heavyBudgetReached()) {
            continueTurn = true;
            return { deferred: true, note: DEFERRED_TOOL_NOTE };
          }
          const asked = focus?.trim();
          const outcome = await inspectStand({
            document: current,
            book: jobBook(),
            brief: [jobBrief(messages), asked ? `Focus: ${asked}` : ""].filter(Boolean).join("\n\n"),
            sourceKind,
            model: resolved.model,
            ...("providerOptions" in resolved ? { providerOptions: resolved.providerOptions } : {}),
            files: inspectionFiles(messages),
            client: activeClient,
            lessons: activeLessons,
            abortSignal,
          });
          if ("error" in outcome) {
            if ("usage" in outcome && outcome.usage) {
              await recordAiRun(gate, {
                chatId: activeChatId,
                projectId: activeProjectId,
                feature: "inspect",
                skill,
                provider: providerId,
                model: modelId,
                usage: outcome.usage,
              });
            }
            return { error: outcome.error };
          }
          inspections += 1;
          current = setReview(current, outcome.inspection);
          const spend = spendFor(providerId, modelId, outcome.usage);
          await recordAiRun(gate, {
            noteId: spend?.id,
            chatId: activeChatId,
            projectId: activeProjectId,
            feature: "inspect",
            skill,
            provider: providerId,
            model: modelId,
            usage: outcome.usage,
          });
          return { document: current, inspection: outcome.inspection, ...(spend ? { spend } : {}) };
        },
        toModelOutput: ({ output }) => ({ type: "text", value: briefInspection(output, { ask: !assembleMode }) }),
      }),
      addJobMaterial: tool({
        description: priceMode
          ? "Pricing mode. Add one board or sheet priced by estimate for this job only. Only for a board or sheet that is in neither <materials> nor <sheets>; never for hardware, labor or anything bought by the piece (that is suggestCosts). Set materialId on the priceBoards pieces cut from it to the id this returns."
          : "Quote mode. Add one board or sheet priced by estimate for this job only. Only for a board or sheet that is in neither <materials> nor <sheets>; never for hardware, labor or anything bought by the piece (that is suggestCosts). Set materialId on the pieces cut from it to the id this returns.",
        inputSchema: z.object({
          name: z.string().min(2).max(70),
          piece: partMaterialSchema.nullable(),
          unit: z.enum(["board", "m2"]),
          priceUsd: z.number().positive(),
          boardWidthMm: z.number().positive().nullable().optional(),
          boardHeightMm: z.number().positive().nullable().optional(),
          thicknessMm: z.number().positive().nullable().optional(),
        }),
        execute: async ({ name, piece, unit, priceUsd, boardWidthMm, boardHeightMm, thicknessMm }) =>
          attempt(() => {
            const priceCents = hidePrices ? 0 : Math.round(priceUsd * 100);
            if (!hidePrices && priceCents <= 0) return { error: "Give a price above zero." };
            const added = addJobMaterial(current, {
              name,
              piece,
              unit,
              priceCents,
              ...(typeof boardWidthMm === "number" ? { boardWidthMm } : {}),
              ...(typeof boardHeightMm === "number" ? { boardHeightMm } : {}),
              ...(typeof thicknessMm === "number" ? { thicknessMm } : {}),
            });
            current = added.document;
            return result({
              materialId: added.id,
              note: hidePrices
                ? "Added on this job (price pending admin/manager review). Set materialId on the pieces cut from it."
                : priceMode
                  ? "Priced by estimate on this job only. Set materialId on the priceBoards pieces cut from it."
                  : "Priced by estimate on this job only. Set materialId on the pieces cut from it.",
            });
          }),
      }),
  };

  if (blenderMode) {
    // Every piece change shows in Blender before the model takes its next step.
    const mirrored = tools as unknown as Record<string, { execute?: (input: unknown, options: unknown) => Promise<unknown> }>;
    for (const name of ["addElements", "addParts", "updateParts", "moveParts", "removeParts", "applyTemplate", "applyDesignPatch", "arrangeParts"]) {
      const original = mirrored[name]?.execute;
      if (!original) continue;
      mirrored[name].execute = async (input, options) => {
        const output = await original(input, options);
        const trouble = await mirror();
        return trouble && output && typeof output === "object" ? { ...output, blender: trouble } : output;
      };
    }
  }
  arrangeForAssembly = tools.arrangeParts.execute as never;

  const assemblePlan = assembleMode ? assemblyBatchPlan(current) : null;
  const assembleBatched = assembleMode && !assembleFollowUp && assemblePlan?.batched === true;
  const rawOutgoing = assembleMode
    ? assemblyHistory(withMentions(messages), {
        keepContinuation: true,
        batched: assembleBatched,
        keepFollowUp: assembleFollowUp,
      })
    : buildMode || priceMode || checkMode || assistantMode
      ? slimQuoteHistory(withMentions(messages))
      : withMentions(messages);
  const outgoing = sanitizeDanglingToolCalls(rawOutgoing);
  if (buildMode || checkMode) {
    const brief = ({ output }: { output: unknown }) => ({ type: "text" as const, value: briefQuoteResult(output) });
    for (const name of ["getDesign", "addElements", "updateParts", "moveParts", "removeParts", "applyTemplate", "applyDesignPatch", "blenderPython", "addJobMaterial"] as const) tools[name].toModelOutput = brief;
  }
  if (priceMode) tools.suggestCosts.toModelOutput = ({ output }) => ({ type: "text", value: briefSuggestCosts(output) });

  const modelMessages = await convertToModelMessages(outgoing, { tools, ignoreIncompleteToolCalls: true });
  const originalMessages = clearContinuationFlag(incomingMessages);
  const run = typeof body.chatId === "string" && body.chatId ? chatRun(gate, { chatId: body.chatId, projectId: body.projectId, files: readFiles(body.files) }) : null;
  const stopper = new AbortController();
  if (run) {
    await run.start(() => stopper.abort());
    // The user's message is stored before the reply starts (with any previous continue flag cleared), so a reload while waiting does not lose it.
    void run.save(originalMessages);
  }

  // Gemini reads attached pictures at high resolution, so small edges and written sizes stay legible.
  function providerOptions() {
    const options = "providerOptions" in resolved ? resolved.providerOptions : undefined;
    if (providerId !== "google" || !pictures.length) return options ? { providerOptions: options } : {};
    return { providerOptions: { ...options, google: { ...options?.google, mediaResolution: "MEDIA_RESOLUTION_HIGH" } } };
  }

  const limitMs = assembleMode ? ASSEMBLE_LIMIT_MS : RUN_LIMIT_MS;
  const deadline = AbortSignal.timeout(limitMs);
  const tooLong = `The model took longer than ${Math.round(limitMs / 60_000)} minutes, so the reply was stopped. Changes made before that are kept. Try again, or pick a faster model.`;

  // Calls in one step start together. These three wait for the ones that started before them.
  const toolGate = createToolGate();
  const timing = createChatLog(Date.now, skill);
  const guarded = tools as unknown as Record<string, { execute?: (input: never, options: never) => Promise<unknown> }>;
  for (const name of Object.keys(guarded)) {
    const original = guarded[name]?.execute;
    if (!original) continue;
    const mode: GateMode = name === "assemble" || name === "assembleSections" || name === "inspect" ? "block" : name === "arrangeParts" ? "wait" : "plain";
    guarded[name].execute = async (input, options) => {
      const slot = timing.toolStart(name);
      let time = { waitMs: 0, runMs: 0 };
      try {
        const output = await runGated({
          gate: toolGate,
          mode,
          run: () => original(input, options),
          onTime: (next) => {
            time = next;
          },
        });
        const steps = readStepCount(output);
        slot.finish({ ...time, ...(steps != null ? { steps } : {}) });
        if ((name === "assemble" || name === "assembleSections" || name === "inspect") && output && typeof output === "object") {
          (output as { ms?: number }).ms = time.runMs;
        }
        return output;
      } catch (error) {
        slot.finish(time);
        throw error;
      }
    };
  }

  const assembleSections = assembleBatched ? buildAssemblySections(current) : null;
  const mentionedIds = new Set<string>([
    ...selection,
    ...readMentions(messages.at(-1)?.metadata).flatMap((mention) => mention.ids),
  ]);
  const fullProviderOptions = "providerOptions" in resolved ? resolved.providerOptions : undefined;
  function plannerProviderOptions(deferred: boolean) {
    const stepEffort = deferred ? "low" : effort === "high" ? "medium" : effort;
    const stepResolved = resolveLanguageModel(providerId, modelId, stepEffort);
    if ("error" in stepResolved) return fullProviderOptions;
    return "providerOptions" in stepResolved ? stepResolved.providerOptions : undefined;
  }
  function currentAssembleStep() {
    if (assembleFollowUp) {
      const check = checkAssembly(current.parts);
      noteAssemblyIssues(check);
      const focusIds = new Set<string>([...mentionedIds, ...assembled.issuePartIds]);
      return {
        instructions: assembleFollowUpPrompt(current, { check, focusIds }),
        activeTools: [...ASSEMBLE_ONLY_TOOLS],
        ...(fullProviderOptions ? { providerOptions: fullProviderOptions } : {}),
      };
    }
    const skipIds = skippedAssemblyIds();
    if (assembleSections) {
      const hasUnplaced = current.parts.some((part) => !part.locked && !assembled.placed.has(part.id) && !skipIds.has(part.id));
      if (hasUnplaced) {
        const stepOpts = plannerProviderOptions(Boolean(pendingDeferredZones?.length));
        return {
          instructions: masterLayoutPrompt(current, assembleSections, {
            placedIds: assembled.placed,
            deferredZones: pendingDeferredZones,
          }),
          activeTools: ["assembleSections" as const],
          ...(stepOpts ? { providerOptions: stepOpts } : {}),
        };
      }
      const check = checkAssembly(current.parts);
      noteAssemblyIssues(check);
      return {
        instructions: assemblePrompt(current, {
          inspect: false,
          placedIds: assembled.placed,
          skipIds,
          issuePartIds: assembled.issuePartIds,
          check,
        }),
        activeTools: [...ASSEMBLE_ONLY_TOOLS],
        ...(fullProviderOptions ? { providerOptions: fullProviderOptions } : {}),
      };
    }
    return {
      instructions: assemblePrompt(current, {
        inspect: false,
        placedIds: assembled.placed,
        skipIds,
        issuePartIds: assembled.issuePartIds,
      }),
      activeTools: [...ASSEMBLE_ONLY_TOOLS],
      ...(fullProviderOptions ? { providerOptions: fullProviderOptions } : {}),
    };
  }
  const initialAssemble = assembleMode ? currentAssembleStep() : null;
  const assembleReadyForSummary = () => {
    if (!assembleMode || assembleFollowUp) return false;
    const skipIds = skippedAssemblyIds();
    const hasUnplaced = current.parts.some((part) => !part.locked && !assembled.placed.has(part.id) && !skipIds.has(part.id));
    return !hasUnplaced && assembled.issuePartIds.size === 0;
  };
  const modelLabel = `${providerId}/${modelId}`;
  const chatSpendNoteId = crypto.randomUUID();
  let stepTokens: TokenCounts = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
  let streamUsagePromise: Promise<number> | null = null;
  function persistStreamUsage(usage?: TokenUsage | null) {
    if (streamUsagePromise) return streamUsagePromise;
    if (!gate) return Promise.resolve(0);
    const effective = usage && ((usage.inputTokens ?? 0) > 0 || (usage.outputTokens ?? 0) > 0) ? usage : countsToTokenUsage(stepTokens);
    streamUsagePromise = recordAiRun(gate, {
      noteId: chatSpendNoteId,
      chatId: activeChatId,
      projectId: activeProjectId,
      feature: "chat",
      skill,
      provider: providerId,
      model: modelId,
      usage: effective,
    });
    return streamUsagePromise;
  }
  const baseSystem = initialAssemble
    ? initialAssemble.instructions
    : assistantMode
      ? assistantSystem()
      : imageMode
        ? imagePrompt(current, { client: activeClient, lessons: activeLessons })
        : checkMode
          ? checkSystem()
          : priceMode
            ? priceSystem()
            : quoteSystem();
  const priceRestrictionNote = hidePrices
    ? "\n\n## Price Visibility Restriction\nThis team member does not have access to shop prices, unit costs, client margins, or quotation totals.\n- Never write, estimate, calculate, or disclose dollar amounts, unit prices, subtotals, VAT, grand totals, or margin percentages in your reply.\n- When summarizing boards, materials, hardware, labor, or quotation scope, list exact quantities, board counts, dimensions (mm), and descriptions — show \"—\" in place of any price.\n- If the user asks for prices, costs, margins, or quote totals, politely explain that prices are visible to admins and managers only."
    : "";
  const stream = streamText({
    model: resolved.model,
    system: `${baseSystem}${priceRestrictionNote}`,
    ...(initialAssemble?.providerOptions ? { providerOptions: initialAssemble.providerOptions } : providerOptions()),
    messages: modelMessages,
    temperature: imageMode || omitTemperature ? undefined : 0,
    ...(assembleBatched
      ? {
          prepareStep: () => currentAssembleStep(),
        }
      : {}),
    stopWhen: [
      stepCountIs(imageMode ? 4 : assembleMode ? 6 : assistantMode ? 8 : checkMode ? 8 : priceMode ? 8 : 12),
      () => {
        const hitSoftLimit = assembleReadyForSummary() ? finalAssembleBudgetReached() : budgetReached();
        if (continueTurn || hitSoftLimit) {
          if (canContinue) continueTurn = true;
          return true;
        }
        return false;
      },
    ],
    activeTools: assembleMode
      ? assembleBatched
        ? [...ASSEMBLE_PARALLEL_TOOLS]
        : [...ASSEMBLE_ONLY_TOOLS]
      : assistantMode
        ? [...ASSISTANT_TOOLS, ...(pastQuotes ? ["findPastQuotes" as const] : [])]
        : imageMode
          ? [...(imageReady ? SIMULATION_TOOLS : IMAGE_TOOLS), ...STUDIO_MEMORY_TOOLS]
          : checkMode
            ? [...CHECK_TOOLS, ...STUDIO_MEMORY_TOOLS, ...(pictures.length ? ["zoomFile" as const] : [])]
            : priceMode
              ? [...PRICE_TOOLS, ...STUDIO_MEMORY_TOOLS, ...(pastQuotes ? ["findPastQuotes" as const] : []), ...(pictures.length ? ["zoomFile" as const] : [])]
              : [...CUT_LIST_TOOLS, ...STUDIO_MEMORY_TOOLS, ...(pastQuotes ? ["findPastQuotes" as const] : []), ...(blenderMode ? BLENDER_TOOLS : []), ...(pictures.length ? ["zoomFile" as const] : [])],
    // A reload or a closed tab does not end the reply. Only Stop does, through the chat's stop flag, or the time limit.
    abortSignal: AbortSignal.any([run ? stopper.signal : request.signal, deadline]),
    ...(process.env.NODE_ENV === "development" && process.env.AI_DEVTOOLS === "1" ? { include: { requestBody: true } } : {}),
    tools,
    onStepStart: () => {
      toolGate.reset();
      timing.stepStart();
    },
    onStepEnd: (event) => {
      timing.stepEnd();
      stepTokens = addTokenCounts(stepTokens, extractTokenCounts(event.usage));
    },
    onEnd: (event) => {
      timing.finish(modelLabel);
      void persistStreamUsage(event.usage);
    },
    onAbort: () => {
      timing.finish(modelLabel, true);
      void persistStreamUsage(countsToTokenUsage(stepTokens));
    },
  });

  // The browser and the server read their own copy of the reply. The server's copy is read to the end
  // whatever happens to the browser, and it is the one that is stored.
  const replyId = messageId();
  const buildMessageMetadata = ({ part }: { part: { type: string; totalUsage?: Parameters<typeof spendFor>[2] } }) => {
    if (part.type === "start") return { skill };
    if (part.type !== "finish") return undefined;
    const spend = part.totalUsage ? spendFor(providerId, modelId, part.totalUsage, chatSpendNoteId) : undefined;
    const willContinue = continueTurn && !deadline.aborted && !stopper.signal.aborted;
    const cont = continuationMetadata(willContinue, continuationCount);
    return { ...(spend ? { spend } : {}), ...cont, skill };
  };
  if (run) {
    const work = () => ({ document: current, costing: costingNow });
    let finalMessages: UIMessage[] | null = null;
    const stored = toUIMessageStream({
      stream: stream.stream,
      tools,
      originalMessages,
      generateMessageId: () => replyId,
      messageMetadata: buildMessageMetadata,
      onStepEnd: ({ messages: saved }) => void run.save(saved, work()),
      onEnd: ({ messages: saved }) => {
        finalMessages = saved;
        return run.save(deadline.aborted ? withNote(saved, tooLong, replyId) : saved, work());
      },
    });
    const done = drain(stored)
      .catch((error: unknown) => console.error("The reply could not be stored", error))
      .finally(async () => {
        await Promise.all([run.finish(), persistStreamUsage(countsToTokenUsage(stepTokens))]);
        // Silently extract candidate mistake/correction lessons as drafts in the background (zero latency to the user).
        if (
          finalMessages &&
          !assembleMode &&
          !imageMode &&
          !deadline.aborted &&
          !stopper.signal.aborted &&
          typeof body.chatId === "string" &&
          hasCorrectionSignal(finalMessages)
        ) {
          try {
            const extracted = await extractLessonsFromChat({
              title: costingNow.quote.title || savedWork.clientName || "Studio chat",
              clientName: savedWork.clientName,
              messages: finalMessages,
              existingLessons: activeLessons,
              onUsage: async ({ model, usage }) => {
                await recordAiRun(gate, {
                  chatId: activeChatId,
                  projectId: activeProjectId,
                  feature: "lessons_auto",
                  skill,
                  model,
                  usage,
                });
              },
            });
            for (const item of extracted) {
              await saveLessonRecord(gate, {
                scope: item.scope,
                clientId: item.scope === "client" && item.clientName.toLowerCase() === savedWork.clientName.toLowerCase() ? savedWork.clientId : null,
                clientName: item.clientName,
                category: item.category,
                mistake: item.mistake,
                rule: item.rule,
                status: "draft",
                source: "auto_extract",
                sourceChatId: body.chatId,
              });
            }
          } catch (error: unknown) {
            console.warn("Background lesson extraction skipped:", error);
          }
        }
      });
    after(() => done);
  }

  const live = stream.toUIMessageStream({
    originalMessages,
    generateMessageId: () => replyId,
    messageMetadata: buildMessageMetadata,
  });
  // The time limit ends the reply like Stop does, which the chat shows as nothing. Say why instead.
  const explained = live.pipeThrough(
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      transform(chunk, controller) {
        controller.enqueue(chunk.type === "abort" && deadline.aborted ? { type: "error", errorText: tooLong } : chunk);
      },
    }),
  );
  return createUIMessageStreamResponse({ stream: explained });
}

/** The stored reply ends with a line saying why it stopped, so the chat shows it after a reload. */
function withNote(messages: UIMessage[], note: string, replyId: string): UIMessage[] {
  const last = messages.at(-1);
  if (last?.role !== "assistant") return [...messages, { id: replyId, role: "assistant", parts: [{ type: "text", text: note }] }];
  return [...messages.slice(0, -1), { ...last, parts: [...last.parts, { type: "text", text: note }] }];
}
