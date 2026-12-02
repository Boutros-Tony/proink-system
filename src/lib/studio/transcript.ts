import { isToolUIPart, type UIMessage } from "ai";

/**
 * The chat to store after a turn. When the request carries every stored message, it is the new chat.
 * When it is missing some (a browser that lost its state), the stored messages stay and the new ones are added after them.
 */
export function mergeTranscript(stored: UIMessage[], incoming: UIMessage[]): UIMessage[] {
  const sent = new Map(incoming.map((message) => [message.id, message]));
  if (stored.every((message) => sent.has(message.id))) return incoming;
  const kept = new Set(stored.map((message) => message.id));
  return [...stored.map((message) => sent.get(message.id) ?? message), ...incoming.filter((message) => !kept.has(message.id))];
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
              return { ...part, output: { ...output, image: path ? `sb://studio-simulations/${path}` : "" } };
            }
          }
          // Strip full DesignDocument snapshots from stored tool outputs — studio_projects.document holds the live drawing.
          if (isToolUIPart(part) && part.state === "output-available" && part.output && typeof part.output === "object" && !Array.isArray(part.output) && "document" in part.output) {
            const rest: Record<string, unknown> = {};
            for (const [key, value] of Object.entries(part.output as Record<string, unknown>)) {
              if (key !== "document") rest[key] = value;
            }
            return { ...part, output: rest } as typeof part;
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
  if (!isToolUIPart(part) || part.state !== "output-available") return part;
  const output = part.output;
  if (!output || typeof output !== "object" || Array.isArray(output)) return part;
  const record = output as Record<string, unknown>;
  const stripImage = part.type === "tool-generateStandImage" && typeof record.image === "string" && record.image.startsWith("data:");
  if (!stripImage && !("document" in record)) return part;
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === "document") continue;
    next[key] = key === "image" && stripImage ? "" : value;
  }
  return { ...part, output: next } as typeof part;
}
