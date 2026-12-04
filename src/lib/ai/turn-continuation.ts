import { getToolName, isToolUIPart, type UIMessage } from "ai";

/**
 * Vercel Hobby caps every function at 300s. A thinking model running addElements, suggestCosts,
 * batched assembly across a large booth (10 pieces per batch, 1 batch per request), and inspect
 * can span many steps. We stop cleanly between steps and let the client continue in a fresh
 * request on the same assistant message.
 */
export const MAX_CONTINUATIONS = 20;

/** Hard safety abort before Vercel's 300s kill so run.save() and run.finish() complete. */
export const RUN_LIMIT_MS_PROD = 285_000;

/** Soft checkpoint between main steps: leaves ~2m 45s of headroom so the current step finishes before 285s. */
export const SOFT_LIMIT_MS_PROD = 120_000;

/**
 * Heavy nested sub-calls (assemble, inspect) can take 2–3+ minutes on high effort.
 * If this much time has already elapsed in the current request, defer them to a fresh 300s request.
 */
export const HEAVY_TOOL_LIMIT_MS_PROD = 60_000;

/** Soft checkpoint for parallel assembly workers inside one Vercel request (~180s leaves >100s headroom before 285s). */
export const WORKER_BUDGET_MS_PROD = 180_000;

export const RUN_LIMIT_MS_LOCAL = 20 * 60_000;
export const SOFT_LIMIT_MS_LOCAL = 18 * 60_000;
export const HEAVY_TOOL_LIMIT_MS_LOCAL = 18 * 60_000;
export const WORKER_BUDGET_MS_LOCAL = 180_000;

export const DEFERRED_TOOL_NOTE =
  "This request reached its time checkpoint before running this tool. When the user clicks Continue, call this tool immediately to pick up where you left off.";

export const STOPPED_TOOL_NOTE = "Stopped before this tool finished.";

type ContinueFlag = { count: number };

function readContinue(metadata: unknown): ContinueFlag | null {
  if (!metadata || typeof metadata !== "object") return null;
  const raw = (metadata as { continue?: unknown }).continue;
  if (!raw || typeof raw !== "object") return null;
  const count = (raw as { count?: unknown }).count;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > MAX_CONTINUATIONS) return null;
  return { count };
}

/** How many continuations have already happened on the trailing assistant message. */
export function readContinuationCount(messages: UIMessage[]): number {
  const last = messages.at(-1);
  if (last?.role !== "assistant") return 0;
  return readContinue(last.metadata)?.count ?? 0;
}

/** True when this assistant message paused cleanly at a time checkpoint and can be resumed by the user. */
export function isContinuingMessage(message: UIMessage | undefined): boolean {
  if (message?.role !== "assistant") return false;
  return readContinue(message.metadata) !== null;
}

/** True when the trailing assistant message paused at a checkpoint and the UI should offer a Continue button. */
export function canContinueTurn(messages: UIMessage[]): boolean {
  const last = messages.at(-1);
  if (!isContinuingMessage(last) || !last) return false;
  // Never offer Continue while waiting for the user to answer an open askUser card.
  const waitingForUser = last.parts.some(
    (part) => isToolUIPart(part) && getToolName(part) === "askUser" && part.state !== "output-available" && part.state !== "output-error",
  );
  return !waitingForUser;
}

/**
 * Clear any `continue` flag from assistant messages before saving an in-progress, stopped, or
 * follow-up turn so finished/aborted chats never stay stuck with a stale Continue flag in storage.
 */
export function clearContinuationFlag(messages: UIMessage[]): UIMessage[] {
  let changed = false;
  const next = messages.map((message) => {
    if (!isContinuingMessage(message)) return message;
    changed = true;
    const rest = message.metadata && typeof message.metadata === "object" ? { ...(message.metadata as Record<string, unknown>) } : {};
    rest.continue = false;
    return { ...message, metadata: rest };
  });
  return changed ? next : messages;
}

/**
 * Metadata emitted on stream finish. Always emits `continue: false` when not continuing, because
 * AI SDK merges metadata into the existing assistant message and would otherwise keep an older flag.
 */
export function continuationMetadata(shouldContinue: boolean, currentCount: number): { continue: ContinueFlag | false } {
  if (shouldContinue && currentCount < MAX_CONTINUATIONS) {
    return { continue: { count: currentCount + 1 } };
  }
  return { continue: false };
}

/**
 * Close any unfinished tool calls left behind by an earlier timeout or Stop so model providers
 * do not reject subsequent messages in the thread. Leaves a trailing open askUser card intact.
 */
export function sanitizeDanglingToolCalls(messages: UIMessage[], reason = STOPPED_TOOL_NOTE): UIMessage[] {
  const lastIndex = messages.length - 1;
  return messages.map((message, index) => {
    if (message.role !== "assistant") return message;
    let changed = false;
    const parts: UIMessage["parts"] = [];
    for (const part of message.parts) {
      if (!isToolUIPart(part) || part.state === "output-available" || part.state === "output-error") {
        parts.push(part);
        continue;
      }
      if (index === lastIndex && getToolName(part) === "askUser") {
        parts.push(part);
        continue;
      }
      changed = true;
      // Partial tool input that never finished streaming cannot be turned into a valid tool call.
      if (part.state === "input-streaming") continue;
      parts.push({
        ...part,
        state: "output-error",
        output: undefined,
        errorText: reason,
      } as UIMessage["parts"][number]);
    }
    return changed ? { ...message, parts } : message;
  });
}

/** Piece ids already placed by arrangeParts or assemble calls in a trailing assistant message (for batched assembly continuations). */
export function placedIdsFromTrailingAssembly(messages: UIMessage[]): Set<string> {
  const placed = new Set<string>();
  const last = messages.at(-1);
  if (last?.role !== "assistant") return placed;
  for (const part of last.parts) {
    if (!isToolUIPart(part) || part.state !== "output-available") continue;
    const name = getToolName(part);
    if (name === "arrangeParts") {
      const input = part.input as { pieces?: Array<{ id?: unknown }> } | undefined;
      const output = part.output as { rejected?: Array<{ id?: unknown }> } | undefined;
      const rejected = new Set((output?.rejected ?? []).flatMap((item) => (typeof item?.id === "string" ? [item.id] : [])));
      for (const piece of input?.pieces ?? []) {
        if (typeof piece?.id === "string" && !rejected.has(piece.id)) placed.add(piece.id);
      }
    } else if (name === "assemble" || name === "assembleSections") {
      const output = part.output as { placedIds?: unknown } | undefined;
      if (Array.isArray(output?.placedIds)) {
        for (const id of output.placedIds) {
          if (typeof id === "string" && id) placed.add(id);
        }
      }
    }
  }
  return placed;
}
