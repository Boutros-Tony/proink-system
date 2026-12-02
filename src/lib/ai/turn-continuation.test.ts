import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import {
  continuationMetadata,
  isContinuingMessage,
  MAX_CONTINUATIONS,
  readContinuationCount,
  shouldAutoContinue,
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

  it("auto-continues when flagged and no askUser question is open", () => {
    expect(shouldAutoContinue([user(), assistant({ continue: { count: 1 } })])).toBe(true);
    expect(shouldAutoContinue([user(), assistant({ continue: false })])).toBe(false);
    expect(isContinuingMessage(assistant({ continue: { count: MAX_CONTINUATIONS } }))).toBe(true);
    expect(isContinuingMessage(assistant({ continue: { count: MAX_CONTINUATIONS + 1 } }))).toBe(false);
  });

  it("does not auto-continue if an askUser tool call is waiting for user input", () => {
    const waiting = assistant({ continue: { count: 1 } }, [
      {
        type: "tool-askUser",
        toolCallId: "call_1",
        state: "input-available",
        input: { questions: [] },
      } as UIMessage["parts"][number],
    ]);
    expect(shouldAutoContinue([user(), waiting])).toBe(false);
  });

  it("emits next count under the cap and explicitly clears with false once done or capped", () => {
    expect(continuationMetadata(true, 0)).toEqual({ continue: { count: 1 } });
    expect(continuationMetadata(true, MAX_CONTINUATIONS - 1)).toEqual({ continue: { count: MAX_CONTINUATIONS } });
    expect(continuationMetadata(true, MAX_CONTINUATIONS)).toEqual({ continue: false });
    expect(continuationMetadata(false, 2)).toEqual({ continue: false });
  });
});
