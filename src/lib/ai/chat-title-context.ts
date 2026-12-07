import type { UIMessage } from "ai";

export type TitleSignals = {
  userTexts: string[];
  assistantTexts: string[];
  filenames: string[];
  clientName?: string;
  partNames?: string[];
  mode?: string;
};

const MAX_USER_CHARS = 500;
const MAX_ASSISTANT_CHARS = 850;
const MAX_TITLE_CHARS = 48;

const TIMEOUT_NOTE = /^the model took longer than \d+ minutes/i;
const GENERIC_TITLES = new Set(["new chat", "untitled", "untitled chat", "chat", "stand", "quote", "quotation"]);
const GENERIC_FILENAME = /^(?:screenshot|whatsapp image|image|img|photo|file|document|scan|untitled|0+\d*)\b/i;

function compactSpace(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function truncateText(value: string, max: number) {
  const clean = compactSpace(value);
  if (clean.length <= max) return clean;
  const slice = clean.slice(0, max);
  const space = slice.lastIndexOf(" ");
  return (space > max * 0.6 ? slice.slice(0, space) : slice).trim();
}

function textFromMessage(message: UIMessage): { texts: string[]; filenames: string[] } {
  const texts: string[] = [];
  const filenames: string[] = [];
  const parts = Array.isArray(message.parts) ? message.parts : [];
  for (const part of parts) {
    if (!part || typeof part !== "object") continue;
    if (part.type === "text" && typeof part.text === "string") {
      const clean = compactSpace(part.text);
      if (clean) texts.push(clean);
    } else if (part.type === "file" && typeof part.filename === "string") {
      const name = compactSpace(part.filename);
      if (name) filenames.push(name);
    }
  }
  const legacyContent = (message as unknown as { content?: unknown }).content;
  if (texts.length === 0 && typeof legacyContent === "string") {
    const clean = compactSpace(legacyContent);
    if (clean) texts.push(clean);
  }
  return { texts, filenames };
}

/**
 * Pull compact text-only signals from a chat transcript so the title model never receives
 * images, base64 payloads, or full 3D/costing JSON.
 */
export function extractTitleSignals(
  messages: UIMessage[],
  extra?: { clientName?: string; partNames?: string[]; filenames?: string[]; mode?: string },
): TitleSignals {
  const userTexts: string[] = [];
  const assistantTexts: string[] = [];
  const filenameSet = new Set<string>();

  for (const name of extra?.filenames ?? []) {
    const clean = compactSpace(name);
    if (clean) filenameSet.add(clean);
  }

  for (const message of messages) {
    if (!message || (message.role !== "user" && message.role !== "assistant")) continue;
    const extracted = textFromMessage(message);
    for (const name of extracted.filenames) filenameSet.add(name);
    const joined = extracted.texts.join("\n").trim();
    if (!joined) continue;

    if (message.role === "user") {
      if (userTexts.length < 2 && !/^continue$/i.test(joined)) {
        userTexts.push(truncateText(joined, MAX_USER_CHARS));
      }
    } else if (message.role === "assistant") {
      // Skip timeout boilerplate so a subsequent successful reply can supply real context.
      if (TIMEOUT_NOTE.test(joined) && assistantTexts.length === 0) continue;
      if (assistantTexts.length < 2) {
        assistantTexts.push(truncateText(joined, MAX_ASSISTANT_CHARS));
      }
    }
  }

  const partNames = (extra?.partNames ?? [])
    .map(compactSpace)
    .filter(Boolean)
    .slice(0, 10);

  return {
    userTexts,
    assistantTexts,
    filenames: [...filenameSet].slice(0, 8),
    ...(extra?.clientName?.trim() ? { clientName: compactSpace(extra.clientName) } : {}),
    ...(partNames.length > 0 ? { partNames } : {}),
    ...(extra?.mode?.trim() ? { mode: compactSpace(extra.mode) } : {}),
  };
}

/** Build the compact text prompt passed to the low-cost title generator. Returns null when there is nothing meaningful to title. */
export function buildTitlePrompt(signals: TitleSignals): string | null {
  const sections: string[] = [];
  if (signals.clientName) {
    sections.push(`Client: ${truncateText(signals.clientName, 80)}`);
  }
  const meaningfulFiles = signals.filenames.filter((name) => !GENERIC_FILENAME.test(name));
  const filesToShow = meaningfulFiles.length > 0 ? meaningfulFiles : signals.filenames;
  if (filesToShow.length > 0) {
    sections.push(`Attached files: ${filesToShow.slice(0, 6).join(", ")}`);
  }
  if (signals.userTexts.length > 0) {
    sections.push(`User message:\n${signals.userTexts.slice(0, 2).join("\n").slice(0, 650)}`);
  }
  if (signals.assistantTexts.length > 0) {
    sections.push(`Assistant reply:\n${signals.assistantTexts.slice(0, 2).join("\n").slice(0, 1100)}`);
  }
  if (signals.partNames && signals.partNames.length > 0) {
    sections.push(`Workshop pieces: ${signals.partNames.slice(0, 10).join(", ")}`);
  }
  if (sections.length === 0) return null;
  if (signals.mode) {
    sections.push(`Mode: ${signals.mode}`);
  }
  return sections.join("\n\n");
}

/** Sanitize and validate a model-generated chat title. */
export function cleanGeneratedTitle(raw: string): string | null {
  if (!raw || typeof raw !== "string") return null;
  const firstLine =
    raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? "";
  let title = firstLine
    .replace(/^(?:title|chat title|subject)\s*:\s*/i, "")
    .replace(/^[-*#>\s]+/, "")
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "")
    .replace(/\*\*/g, "")
    .replace(/\.{2,}|…+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.,;:!?—–\-(\[{]+$/g, "")
    .trim();

  if (!title) return null;

  if (title.length > MAX_TITLE_CHARS) {
    const slice = title.slice(0, MAX_TITLE_CHARS + 1);
    const space = slice.lastIndexOf(" ");
    title = (space > 12 ? slice.slice(0, space) : title.slice(0, MAX_TITLE_CHARS))
      .replace(/[.,;:!?—–\-(\[{]+$/g, "")
      .trim();
  }

  if (title.length < 2 || GENERIC_TITLES.has(title.toLowerCase())) return null;
  return title.charAt(0).toUpperCase() + title.slice(1);
}
