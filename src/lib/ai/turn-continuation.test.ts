import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import {
  canContinueTurn,
  clearContinuationFlag,
  continuationMetadata,
  isContinuingMessage,
  MAX_CONTINUATIONS,
  placedIdsFromTrailingAssembly,
  readContinuationCount,
  sanitizeDanglingToolCalls,
  STOPPED_TOOL_NOTE,
} from "./turn-continuation";

function assistant(metadata?: unknown, parts: UIMessage["parts"] = []): UIMessage {
  return { id: "msg_1", role: "assistant", parts, ...(metadata !== undefined ? { metadata } : {}) };
}

function user(text = "hi"): UIMessage {
  return { id: "msg_u", role: "user", parts: [{ type: "text", text }] };
}

describe("turn-continuation", () => {
  it("reads continuation count only from a trailing assistant message", () => {
    expect(readContinuationCount([user()])).toBe(0);
    expect(readContinuationCount([assistant({ continue: { count: 2 } })])).toBe(2);
    expect(readContinuationCount([assistant({ continue: { count: 2 } }), user()])).toBe(0);
    expect(readContinuationCount([assistant({ continue: false })])).toBe(0);
    expect(readContinuationCount([assistant({ continue: { count: MAX_CONTINUATIONS + 1 } })])).toBe(0);
  });

  it("offers Continue when flagged and no askUser question is open", () => {
    expect(canContinueTurn([user(), assistant({ continue: { count: 1 } })])).toBe(true);
    expect(canContinueTurn([user(), assistant({ continue: false })])).toBe(false);
    expect(isContinuingMessage(assistant({ continue: { count: MAX_CONTINUATIONS } }))).toBe(true);
    expect(isContinuingMessage(assistant({ continue: { count: MAX_CONTINUATIONS + 1 } }))).toBe(false);
  });

  it("does not offer Continue if an askUser tool call is waiting for user input", () => {
    const waiting = assistant({ continue: { count: 1 } }, [
      {
        type: "tool-askUser",
        toolCallId: "call_1",
        state: "input-available",
        input: { questions: [] },
      } as UIMessage["parts"][number],
    ]);
    expect(canContinueTurn([user(), waiting])).toBe(false);
  });

  it("clears stale continue flags while preserving other metadata", () => {
    const flagged = assistant({ continue: { count: 2 }, spend: { costCents: 12 } });
    const cleaned = clearContinuationFlag([user(), flagged]);
    expect(canContinueTurn(cleaned)).toBe(false);
    expect(cleaned[1].metadata).toEqual({ continue: false, spend: { costCents: 12 } });
    const alreadyClean = [user(), assistant({ continue: false })];
    expect(clearContinuationFlag(alreadyClean)).toBe(alreadyClean);
  });

  it("emits next count under the cap and explicitly clears with false once done or capped", () => {
    expect(continuationMetadata(true, 0)).toEqual({ continue: { count: 1 } });
    expect(continuationMetadata(true, MAX_CONTINUATIONS - 1)).toEqual({ continue: { count: MAX_CONTINUATIONS } });
    expect(continuationMetadata(true, MAX_CONTINUATIONS)).toEqual({ continue: false });
    expect(continuationMetadata(false, 2)).toEqual({ continue: false });
  });

  it("closes dangling server tool calls in history while keeping a trailing open askUser", () => {
    const broken = assistant(undefined, [
      { type: "tool-addElements", toolCallId: "c1", state: "output-available", input: {}, output: { ok: true } } as UIMessage["parts"][number],
      { type: "tool-assemble", toolCallId: "c2", state: "input-available", input: {} } as UIMessage["parts"][number],
      { type: "tool-inspect", toolCallId: "c3", state: "input-streaming", input: {} } as UIMessage["parts"][number],
    ]);
    const cleaned = sanitizeDanglingToolCalls([user(), broken, user("continue")]);
    expect(cleaned[1].parts).toHaveLength(2);
    expect((cleaned[1].parts[0] as { state: string }).state).toBe("output-available");
    expect((cleaned[1].parts[1] as { state: string; errorText?: string })).toMatchObject({
      state: "output-error",
      errorText: STOPPED_TOOL_NOTE,
    });

    const openAsk = assistant(undefined, [
      { type: "tool-askUser", toolCallId: "c4", state: "input-available", input: { questions: [] } } as UIMessage["parts"][number],
    ]);
    const kept = sanitizeDanglingToolCalls([user(), openAsk]);
    expect((kept[1].parts[0] as { state: string }).state).toBe("input-available");
  });

  it("collects already-placed piece ids from trailing arrangeParts calls", () => {
    const msg = assistant(undefined, [
      {
        type: "tool-arrangeParts",
        toolCallId: "a1",
        state: "output-available",
        input: { pieces: [{ id: "p1" }, { id: "p2" }, { id: "p3" }] },
        output: { placed: 2, rejected: [{ id: "p3", reason: "size changed" }] },
      } as UIMessage["parts"][number],
    ]);
    expect([...placedIdsFromTrailingAssembly([user(), msg])]).toEqual(["p1", "p2"]);
  });
});
