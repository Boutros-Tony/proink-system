import { isPriceHidden } from "@/lib/studio/access";
import { createClient } from "@/lib/supabase/client";

export type SearchScope = "all" | "chats" | "clients" | "quotations" | "materials";
export type SearchKind = "chat" | "client" | "quotation" | "material";

export type ChatSearchHit = {
  kind: "chat";
  id: string;
  title: string;
  clientName: string;
  snippet: string;
  projectId: string;
  mode: string;
  messageCount: number;
  updatedAt: string;
  rank: number;
};

export type ClientSearchHit = {
  kind: "client";
  id: string;
  name: string;
  subtitle: string;
  snippet: string;
  chatCount: number;
  contactCount: number;
  locationCount: number;
  updatedAt: string;
  rank: number;
};

export type QuotationSearchHit = {
  kind: "quotation";
  id: string;
  ref: string;
  revision: number;
  status: string;
  title: string;
  clientName: string;
  snippet: string;
  grandTotalCents: number | null;
  currency: string;
  projectId: string | null;
  chatId: string | null;
  pdfPath: string | null;
  updatedAt: string;
  rank: number;
};

export type MaterialSearchHit = {
  kind: "material";
  id: string;
  itemType: "board" | "item";
  title: string;
  subtitle: string;
  unit: string;
  priceCents: number | null;
  group: string | null;
  updatedAt: string;
  rank: number;
};

export type SearchHit = ChatSearchHit | ClientSearchHit | QuotationSearchHit | MaterialSearchHit;

type RpcRow = {
  kind: string;
  id: string;
  title: string;
  subtitle: string | null;
  snippet: string | null;
  meta: Record<string, unknown> | null;
  updated_at: string | null;
  rank: number | null;
};

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function parseHit(row: RpcRow): SearchHit | null {
  const meta = row.meta ?? {};
  const updatedAt = row.updated_at ?? "";
  const rank = asNumber(row.rank, 0);
  const snippet = (row.snippet ?? "").trim();

  if (row.kind === "chat") {
    return {
      kind: "chat",
      id: row.id,
      title: row.title || "Untitled chat",
      clientName: asString(meta.clientName, row.subtitle ?? ""),
      snippet,
      projectId: asString(meta.projectId),
      mode: asString(meta.mode, "quote"),
      messageCount: asNumber(meta.messageCount, 0),
      updatedAt,
      rank,
    };
  }

  if (row.kind === "client") {
    return {
      kind: "client",
      id: row.id,
      name: row.title,
      subtitle: row.subtitle ?? "",
      snippet,
      chatCount: asNumber(meta.chatCount, 0),
      contactCount: asNumber(meta.contactCount, 0),
      locationCount: asNumber(meta.locationCount, 0),
      updatedAt,
      rank,
    };
  }

  if (row.kind === "quotation") {
    const hidePrices = isPriceHidden();
    const rawTotal = meta.grandTotalCents;
    return {
      kind: "quotation",
      id: row.id,
      ref: asString(meta.ref, "Draft"),
      revision: asNumber(meta.revision, 1),
      status: asString(meta.status, "draft"),
      title: row.title,
      clientName: asString(meta.clientName, row.subtitle ?? ""),
      snippet,
      grandTotalCents: hidePrices || rawTotal == null ? null : asNumber(rawTotal, 0),
      currency: asString(meta.currency, "USD"),
      projectId: asNullableString(meta.projectId),
      chatId: asNullableString(meta.chatId),
      pdfPath: hidePrices ? null : asNullableString(meta.pdfPath),
      updatedAt,
      rank,
    };
  }

  if (row.kind === "material") {
    const hidePrices = isPriceHidden();
    const rawPrice = meta.priceCents;
    return {
      kind: "material",
      id: row.id,
      itemType: meta.itemType === "item" ? "item" : "board",
      title: row.title,
      subtitle: row.subtitle ?? "",
      unit: asString(meta.unit),
      priceCents: hidePrices || rawPrice == null ? null : asNumber(rawPrice, 0),
      group: asNullableString(meta.group),
      updatedAt,
      rank,
    };
  }

  return null;
}

export async function searchStudio(options: {
  query: string;
  scope: SearchScope;
  client?: string | null;
  limit?: number;
}): Promise<SearchHit[]> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("studio_search", {
    p_query: options.query.trim(),
    p_scope: options.scope,
    p_client: options.client?.trim() || null,
    p_limit: options.limit ?? 30,
    p_mask_prices: isPriceHidden(),
  });
  if (error) throw new Error(error.message);
  if (!Array.isArray(data)) return [];
  return (data as RpcRow[]).flatMap((row) => {
    const parsed = parseHit(row);
    return parsed ? [parsed] : [];
  });
}

export async function resolveQuotationPdfUrl(pdfPath: string): Promise<string | null> {
  if (isPriceHidden()) return null;
  const supabase = createClient();
  const { data, error } = await supabase.storage.from("studio-quotations").createSignedUrl(pdfPath, 60 * 60);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

/** Accent-insensitive lowercase fold for matching and highlighting (e.g. "kronung" -> "Krönung"). */
export function foldText(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export type HighlightSegment = { text: string; match: boolean };

/**
 * Split `text` into matched and unmatched segments for accent-insensitive query tokens.
 * Maps folded character offsets back to original string indices so diacritics stay intact.
 */
export function highlightSegments(text: string, query: string): HighlightSegment[] {
  if (!text) return [];
  const words = [...new Set(foldText(query).split(/[^a-z0-9\p{L}\p{N}]+/iu).filter((word) => word.length >= 2))];
  if (words.length === 0) return [{ text, match: false }];

  // Build folded string alongside an index map back into `text`.
  let folded = "";
  const map: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const piece = foldText(text[i]);
    for (let j = 0; j < piece.length; j += 1) {
      folded += piece[j];
      map.push(i);
    }
  }
  if (!folded) return [{ text, match: false }];

  const ranges: [number, number][] = [];
  for (const word of words) {
    let from = folded.indexOf(word);
    while (from !== -1) {
      const startOrig = map[from];
      const endFoldIdx = from + word.length - 1;
      const endOrig = (map[endFoldIdx] ?? startOrig) + 1;
      ranges.push([startOrig, endOrig]);
      from = folded.indexOf(word, from + word.length);
    }
  }

  if (ranges.length === 0) return [{ text, match: false }];
  ranges.sort((a, b) => a[0] - b[0]);

  const merged: [number, number][] = [];
  for (const range of ranges) {
    const prev = merged.at(-1);
    if (prev && range[0] <= prev[1]) prev[1] = Math.max(prev[1], range[1]);
    else merged.push([range[0], range[1]]);
  }

  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) segments.push({ text: text.slice(cursor, start), match: false });
    segments.push({ text: text.slice(start, end), match: true });
    cursor = end;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), match: false });
  return segments;
}

/** Hide a chat snippet when it only repeats the chat title and adds no new message context. */
export function shouldShowSnippet(title: string, snippet: string, query: string): boolean {
  const trimmed = snippet.trim();
  if (!trimmed) return false;
  const foldedTitle = foldText(title);
  const foldedSnippet = foldText(trimmed.replace(/^…|…$/g, "").trim());
  if (!foldedSnippet) return false;
  if (foldedTitle === foldedSnippet || foldedTitle.includes(foldedSnippet)) return false;
  // If the snippet literally just starts with the whole title and barely extends past it, keep it clean.
  if (foldedSnippet.startsWith(foldedTitle) && foldedSnippet.length - foldedTitle.length < 18 && foldText(query).length > 0 && foldedTitle.includes(foldText(query))) {
    return false;
  }
  return true;
}

/** Compact relative timestamp (e.g. "Just now", "12m", "3h", "Yesterday", "Nov 9"). */
export function formatRelativeDate(iso: string, now = Date.now()): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay === 1) return "Yesterday";
  if (diffDay < 7) return `${diffDay}d`;
  const date = new Date(ts);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString("en-GB", sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "2-digit" });
}
