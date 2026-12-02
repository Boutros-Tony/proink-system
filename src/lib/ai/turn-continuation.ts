import { getToolName, isToolUIPart, type UIMessage } from "ai";

/**
 * Vercel Hobby caps every function at 300s. A thinking model running addElements, suggestCosts,
 * assemble, and inspect in one reply can easily pass that. We stop cleanly between steps before
 * the hard limit and let the client continue in a fresh request on the same assistant message.
 */
export const MAX_CONTINUATIONS = 4;

/** Hard safety abort before Vercel's 300s kill so run.save() and run.finish() complete. */
export const RUN_LIMIT_MS_PROD = 285_000;

/** Soft checkpoint: stop before starting a new step or nested sub-agent call, leaving ~90s for the current step to finish. */
export const SOFT_LIMIT_MS_PROD = 210_000;

export const RUN_LIMIT_MS_LOCAL = 20 * 60_000;
export const SOFT_LIMIT_MS_LOCAL = 18 * 60_000;

export const DEFERRED_TOOL_NOTE =
  "This request reached its time checkpoint before running this tool. The next request is starting automatically — call this tool immediately to continue.";

type ContinueFlag = { count: number };

function readContinue(metadata: unknown): ContinueFlag | null {
  if (!metadata || typeof metadata !== "object") return null;
  const raw = (metadata as { continue?: unknown }).continue;
  if (!raw || typeof raw !== "object") return null;
  const count = (raw as { count?: unknown }).count;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > MAX_CONTINUATIONS) return null;
  return { count };
}

/** How many auto-continuations have already happened on the trailing assistant message. */
export function readContinuationCount(messages: UIMessage[]): number {
  const last = messages.at(-1);
  if (last?.role !== "assistant") return 0;
  return readContinue(last.metadata)?.count ?? 0;
}

/** True when this assistant message paused cleanly at a time checkpoint and should continue automatically. */
export function isContinuingMessage(message: UIMessage | undefined): boolean {
  if (message?.role !== "assistant") return false;
  return readContinue(message.metadata) !== null;
}

/** True when the chat should immediately fire a continuation request on the same assistant message. */
export function shouldAutoContinue(messages: UIMessage[]): boolean {
  const last = messages.at(-1);
  if (!isContinuingMessage(last) || !last) return false;
  // Never auto-continue while waiting for the user to answer an open askUser card.
  const waitingForUser = last.parts.some(
    (part) => isToolUIPart(part) && getToolName(part) === "askUser" && part.state !== "output-available" && part.state !== "output-error",
  );
  return !waitingForUser;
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
