import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import { mergeTranscript, rehydrateProviderMetadata, slimOutboundMessages, slimTranscript } from "./transcript";

function text(id: string, role: UIMessage["role"], words: string): UIMessage {
  return { id, role, parts: [{ type: "text", text: words }] };
}

describe("chat transcript", () => {
  it("stores the request as the chat when it carries every stored message", () => {
    const stored = [text("u1", "user", "price this"), text("a1", "assistant", "$100")];
    const incoming = [...stored, text("u2", "user", "and the boards?"), text("a2", "assistant", "2 boards")];
    expect(mergeTranscript(stored, incoming)).toBe(incoming);
  });

  it("keeps stored messages a browser lost, and adds the new turn after them", () => {
    const stored = [text("u1", "user", "price this"), text("a1", "assistant", "$100")];
    const incoming = [text("u2", "user", "hello again"), text("a2", "assistant", "hi")];
    expect(mergeTranscript(stored, incoming).map((message) => message.id)).toEqual(["u1", "a1", "u2", "a2"]);
  });

  it("never stores an empty chat over a full one", () => {
    const stored = [text("u1", "user", "price this"), text("a1", "assistant", "$100")];
    expect(mergeTranscript(stored, [])).toEqual(stored);
  });

  it("stores links instead of inline files and pictures", async () => {
    const messages: UIMessage[] = [
      {
        id: "u1",
        role: "user",
        parts: [
          { type: "file", mediaType: "image/png", filename: "sheet.png", url: "data:image/png;base64,AAAA" },
          { type: "file", mediaType: "image/png", filename: "lost.png", url: "data:image/png;base64,BBBB" },
        ],
      },
      {
        id: "a1",
        role: "assistant",
        parts: [{ type: "tool-generateStandImage", toolCallId: "t1", state: "output-available", input: { description: "x" }, output: { image: "data:image/png;base64,CCCC" } }],
      },
    ];
    const slim = await slimTranscript(messages, { "sheet.png": "p1/a-sheet.png" }, async () => "p1/sim.png");
    const files = slim[0].parts as { url: string }[];
    expect(files.map((part) => part.url)).toEqual(["sb://studio-attachments/p1/a-sheet.png", ""]);
    expect((slim[1].parts[0] as { output: { image: string } }).output.image).toBe("sb://studio-simulations/p1/sim.png");
  });

  it("drops full document snapshots from stored tool outputs while keeping summaries", async () => {
    const messages: UIMessage[] = [
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-arrangeParts",
            toolCallId: "t1",
            state: "output-available",
            input: {},
            output: { document: { parts: [{ id: "p1" }] }, placed: 10, check: { overlaps: [], floating: [] } },
          },
        ],
      },
    ];
    const slim = await slimTranscript(messages, {}, async () => null);
    expect((slim[0].parts[0] as { output: Record<string, unknown> }).output).toEqual({
      placed: 10,
      check: { overlaps: [], floating: [] },
    });
  });

  it("sends storage links for inline files and leaves links already stored", () => {
    const messages: UIMessage[] = [
      {
        id: "u1",
        role: "user",
        parts: [
          { type: "file", mediaType: "image/png", filename: "sheet.png", url: "data:image/png;base64,AAAA" },
          { type: "file", mediaType: "image/png", filename: "kept.png", url: "sb://studio-attachments/p1/kept.png" },
          { type: "file", mediaType: "image/png", filename: "orphan.png", url: "data:image/png;base64,BBBB" },
        ],
      },
    ];
    const before = structuredClone(messages);
    const slim = slimOutboundMessages(messages, { "sheet.png": "p1/sheet.png" });
    const urls = (slim[0].parts as { url: string }[]).map((part) => part.url);
    expect(urls).toEqual(["sb://studio-attachments/p1/sheet.png", "sb://studio-attachments/p1/kept.png", "data:image/png;base64,BBBB"]);
    expect(messages).toEqual(before);
    expect(slim).not.toBe(messages);
  });

  it("drops a generated picture and the drawing from tool results, and keeps the small fields", () => {
    const messages: UIMessage[] = [
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-generateStandImage",
            toolCallId: "t1",
            state: "output-available",
            input: { description: "x" },
            output: { image: "data:image/png;base64,CCCC", note: "shown" },
          },
          {
            type: "tool-addParts",
            toolCallId: "t2",
            state: "output-available",
            input: {},
            output: { document: { parts: [1] }, issues: [{ severity: "error", message: "overlap" }], ids: ["a"] },
          },
          {
            type: "dynamic-tool",
            toolName: "updateParts",
            toolCallId: "t3",
            state: "output-available",
            input: {},
            output: { document: { parts: [2] }, issues: [], placed: 1 },
          },
          {
            type: "tool-generateStandImage",
            toolCallId: "t4",
            state: "output-available",
            input: { description: "y" },
            output: { image: "sb://studio-simulations/p1/sim.png" },
          },
        ],
      },
    ];
    const before = structuredClone(messages);
    const slim = slimOutboundMessages(messages, {});
    const parts = slim[0].parts as { output: Record<string, unknown> }[];
    expect(parts[0].output).toEqual({ image: "", note: "shown" });
    expect(parts[1].output).toEqual({ issues: [{ severity: "error", message: "overlap" }], ids: ["a"] });
    expect(parts[2].output).toEqual({ issues: [], placed: 1 });
    expect(parts[3].output).toEqual({ image: "sb://studio-simulations/p1/sim.png" });
    expect(messages).toEqual(before);
  });

  it("drops duplicate resultProviderMetadata on save while keeping callProviderMetadata", async () => {
    const messages = [
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-arrangeParts",
            toolCallId: "t1",
            state: "output-available",
            input: {},
            output: { placed: 5, document: { parts: [] } },
            callProviderMetadata: { google: { thoughtSignature: "SIG_A" } },
            resultProviderMetadata: { google: { thoughtSignature: "SIG_A" } },
          },
        ],
      },
    ] as unknown as UIMessage[];
    const slim = await slimTranscript(messages, {}, async () => null);
    const part = slim[0].parts[0] as unknown as Record<string, unknown>;
    expect(part.callProviderMetadata).toEqual({ google: { thoughtSignature: "SIG_A" } });
    expect(part.resultProviderMetadata).toBeUndefined();
    expect(part.output).toEqual({ placed: 5 });
  });

  it("rehydrates callProviderMetadata and providerMetadata onto slim UI messages", () => {
    const stored = [
      {
        id: "a1",
        role: "assistant",
        parts: [
          { type: "reasoning", text: "thinking", providerMetadata: { google: { thoughtSignature: "SIG_R" } } },
          {
            type: "tool-arrangeParts",
            toolCallId: "t1",
            state: "output-available",
            input: {},
            output: { placed: 5 },
            callProviderMetadata: { google: { thoughtSignature: "SIG_T1" } },
          },
        ],
      },
    ] as unknown as UIMessage[];
    const slimIncoming = [
      {
        id: "a1",
        role: "assistant",
        parts: [
          { type: "reasoning", text: "thinking" },
          { type: "tool-arrangeParts", toolCallId: "t1", state: "output-available", input: {}, output: { placed: 5 } },
        ],
      },
      text("u2", "user", "make it taller"),
    ] as unknown as UIMessage[];

    const hydrated = rehydrateProviderMetadata(stored, slimIncoming);
    expect((hydrated[0].parts[0] as unknown as Record<string, unknown>).providerMetadata).toEqual({ google: { thoughtSignature: "SIG_R" } });
    expect((hydrated[0].parts[1] as unknown as Record<string, unknown>).callProviderMetadata).toEqual({ google: { thoughtSignature: "SIG_T1" } });

    const merged = mergeTranscript(stored, slimIncoming);
    expect((merged[0].parts[1] as unknown as Record<string, unknown>).callProviderMetadata).toEqual({ google: { thoughtSignature: "SIG_T1" } });
    expect(merged).toHaveLength(2);
  });
});
