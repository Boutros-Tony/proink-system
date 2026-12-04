import { isToolUIPart, type UIMessage } from "ai";

/**
 * Restore server-stored provider metadata (`callProviderMetadata` / `providerMetadata`, e.g. Gemini thought signatures)
 * onto incoming messages that the browser loaded in slim UI mode.
 * Returns the original array reference when nothing needed restoration.
 */
export function rehydrateProviderMetadata(stored: UIMessage[], incoming: UIMessage[]): UIMessage[] {
  if (stored.length === 0 || incoming.length === 0) return incoming;
  const byId = new Map(stored.map((message) => [message.id, message]));
  let anyChanged = false;
  const next = incoming.map((message) => {
    const saved = byId.get(message.id);
    if (!saved || !Array.isArray(saved.parts) || !Array.isArray(message.parts)) return message;
    const savedToolByCallId = new Map<string, Record<string, unknown>>();
    for (const part of saved.parts) {
      if (isToolUIPart(part) && part.toolCallId) {
        savedToolByCallId.set(part.toolCallId, part as unknown as Record<string, unknown>);
      }
    }
    let msgChanged = false;
    const parts = message.parts.map((part, index) => {
      const record = part as unknown as Record<string, unknown>;
      const match =
        isToolUIPart(part) && part.toolCallId
          ? savedToolByCallId.get(part.toolCallId)
          : (saved.parts[index] as unknown as Record<string, unknown> | undefined);
      if (!match || match.type !== record.type) return part;
      const restoreCallMeta = !("callProviderMetadata" in record) && "callProviderMetadata" in match && match.callProviderMetadata !== undefined;
      const restoreMeta = !("providerMetadata" in record) && "providerMetadata" in match && match.providerMetadata !== undefined;
      if (!restoreCallMeta && !restoreMeta) return part;
      msgChanged = true;
      return {
        ...record,
        ...(restoreCallMeta ? { callProviderMetadata: match.callProviderMetadata } : {}),
        ...(restoreMeta ? { providerMetadata: match.providerMetadata } : {}),
      } as typeof part;
    });
    if (!msgChanged) return message;
    anyChanged = true;
    return { ...message, parts };
  });
  return anyChanged ? next : incoming;
}

/**
 * The chat to store after a turn. When the request carries every stored message, it is the new chat.
 * When it is missing some (a browser that lost its state), the stored messages stay and the new ones are added after them.
 * Provider metadata (e.g. thoughtSignature) from stored messages is always preserved even when the client sent slim messages.
 */
export function mergeTranscript(stored: UIMessage[], incoming: UIMessage[]): UIMessage[] {
  const hydrated = rehydrateProviderMetadata(stored, incoming);
  const sent = new Map(hydrated.map((message) => [message.id, message]));
  if (stored.every((message) => sent.has(message.id))) return hydrated;
  const kept = new Set(stored.map((message) => message.id));
  return [...stored.map((message) => sent.get(message.id) ?? message), ...hydrated.filter((message) => !kept.has(message.id))];
}

/**
 * Inline files are swapped for their storage path, so a chat row stays small.
 * `files` maps an attachment's file name to where it was uploaded. `image` stores a generated picture and returns its path.
 */
export async function slimTranscript(messages: UIMessage[], files: Record<string, string>, image: (dataUrl: string, key: string) => Promise<string | null>) {
  return Promise.all(
    messages.map(async (message) => ({
      ...message,
      parts: await Promise.all(
        message.parts.map(async (part) => {
          if (part.type === "file" && part.url?.startsWith("data:")) {
            const path = part.filename ? files[part.filename] : undefined;
            return { ...part, url: path ? `sb://studio-attachments/${path}` : "" };
          }
          if (part.type === "tool-generateStandImage" && part.state === "output-available") {
            const output = part.output as { image?: unknown } | null;
            if (typeof output?.image === "string" && output.image.startsWith("data:")) {
              const path = await image(output.image, part.toolCallId);
              const nextPart = { ...part, output: { ...output, image: path ? `sb://studio-simulations/${path}` : "" } } as unknown as Record<string, unknown>;
              delete nextPart.resultProviderMetadata;
              return nextPart as unknown as typeof part;
            }
          }
          // Strip full DesignDocument snapshots from stored tool outputs (studio_projects.document holds the live drawing)
          // and drop duplicate resultProviderMetadata (callProviderMetadata already holds thought signatures).
          if (isToolUIPart(part)) {
            const record = part as unknown as Record<string, unknown>;
            const hasDupMeta = "resultProviderMetadata" in record;
            const hasDoc =
              part.state === "output-available" &&
              part.output &&
              typeof part.output === "object" &&
              !Array.isArray(part.output) &&
              "document" in part.output;
            if (hasDupMeta || hasDoc) {
              const nextPart: Record<string, unknown> = {};
              for (const [key, value] of Object.entries(record)) {
                if (key === "resultProviderMetadata") continue;
                nextPart[key] = value;
              }
              if (hasDoc) {
                const rest: Record<string, unknown> = {};
                for (const [key, value] of Object.entries(part.output as Record<string, unknown>)) {
                  if (key !== "document") rest[key] = value;
                }
                nextPart.output = rest;
              }
              return nextPart as unknown as typeof part;
            }
          }
          return part;
        }),
      ),
    })),
  );
}

/**
 * The copy of the chat posted on every turn. Uploaded files go out as storage links,
 * and finished tool results leave out the drawing and the generated picture.
 * The messages on screen are not changed.
 */
export function slimOutboundMessages(messages: UIMessage[], files: Record<string, string>): UIMessage[] {
  return messages.map((message) => {
    let changed = false;
    const parts = message.parts.map((part) => {
      const next = slimOutboundPart(part, files);
      if (next !== part) changed = true;
      return next;
    });
    return changed ? { ...message, parts } : message;
  });
}

function slimOutboundPart(part: UIMessage["parts"][number], files: Record<string, string>): UIMessage["parts"][number] {
  if (part.type === "file" && part.url?.startsWith("data:")) {
    const path = part.filename ? files[part.filename] : undefined;
    if (path) return { ...part, url: `sb://studio-attachments/${path}` };
  }
  if (!isToolUIPart(part)) return part;
  const partRecord = part as unknown as Record<string, unknown>;
  const dropResultMeta = "resultProviderMetadata" in partRecord;
  const hasObjectOutput = part.state === "output-available" && part.output && typeof part.output === "object" && !Array.isArray(part.output);
  const outputRecord = hasObjectOutput ? (part.output as Record<string, unknown>) : null;
  const stripImage = Boolean(outputRecord && part.type === "tool-generateStandImage" && typeof outputRecord.image === "string" && outputRecord.image.startsWith("data:"));
  const stripDoc = Boolean(outputRecord && "document" in outputRecord);
  if (!dropResultMeta && !stripImage && !stripDoc) return part;
  const nextPart: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(partRecord)) {
    if (key === "resultProviderMetadata") continue;
    nextPart[key] = value;
  }
  if (outputRecord && (stripImage || stripDoc)) {
    const nextOutput: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(outputRecord)) {
      if (key === "document") continue;
      nextOutput[key] = key === "image" && stripImage ? "" : value;
    }
    nextPart.output = nextOutput;
  }
  return nextPart as unknown as typeof part;
}
