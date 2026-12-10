import type { UIMessage } from "ai";
import { PRICE_DASH, redactPriceText } from "@/lib/studio/permissions";
import type { StudioGate } from "@/lib/studio/server-data";
import { foldText } from "@/lib/studio/search";
import { readCosting } from "@/lib/systems/costing";
import { openDesignDocument } from "@/lib/systems/modular/schema";

export const LESSON_SCOPES = ["shop", "client"] as const;
export type LessonScope = (typeof LESSON_SCOPES)[number];

export const LESSON_CATEGORIES = ["pricing", "cut_list", "assembly", "check", "client", "general"] as const;
export type LessonCategory = (typeof LESSON_CATEGORIES)[number];

export const LESSON_STATUSES = ["active", "draft", "archived"] as const;
export type LessonStatus = (typeof LESSON_STATUSES)[number];

export const LESSON_SOURCES = ["manual", "chat_tool", "auto_extract", "backfill"] as const;
export type LessonSource = (typeof LESSON_SOURCES)[number];

export type ClientContactInfo = {
  name: string;
  role: string;
  phone: string;
  email: string;
};

export type ClientLocationInfo = {
  id?: string;
  place: string;
  spot: string;
  widthMm: number;
  heightMm: number;
  depthMm: number;
  notes?: string;
  photoCount?: number;
};

export type ClientProfile = {
  id: string;
  name: string;
  marginPercent?: number;
  contacts: ClientContactInfo[];
  locations: ClientLocationInfo[];
  photoCount?: number;
  unassignedPhotoCount?: number;
};

export type ClientLookupItem = ClientProfile & {
  recentChats: Array<{
    chatId: string;
    title: string;
    updatedAt: string;
  }>;
  quotations: Array<{
    ref: string;
    revision: number;
    title: string;
    status: string;
    grandTotalUsd: number | null;
    issuedAt: string;
  }>;
};

export type StudioLesson = {
  id: string;
  scope: LessonScope;
  clientId: string | null;
  clientName: string;
  category: LessonCategory;
  mistake: string;
  rule: string;
  status: LessonStatus;
  source: LessonSource;
  sourceChatId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PastChatHit = {
  chatId: string;
  projectId: string;
  title: string;
  clientName: string;
  mode: string;
  messageCount: number;
  updatedAt: string;
  snippet: string;
};

export type StudioQuotationHit = {
  ref: string;
  revision: number;
  status: string;
  title: string;
  clientName: string;
  grandTotalUsd: number | null;
  issuedAt: string;
  chatId: string | null;
  snippet: string;
};

export type PastChatDigest = {
  chatId: string;
  title: string;
  clientName: string;
  mode: string;
  sourceKind: string;
  updatedAt: string;
  partCount: number;
  assembled: boolean;
  quotations: Array<{ ref: string; revision: number; status: string; title: string; grandTotalUsd: number | null }>;
  transcript: string;
};

/** Shared tools added across studio skills for client DB access, old chat memory, and saving lessons. */
export const STUDIO_MEMORY_TOOLS = ["lookupClient", "searchPastChats", "readPastChat", "saveLesson"] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID_RE.test(value.trim());
}

function escapeIlike(value: string): string {
  return value.replace(/[%_\\]/g, "\\$&");
}

function formatCm(mm: number): string {
  if (!mm || mm <= 0) return "";
  const cm = mm / 10;
  return Number.isInteger(cm) ? `${cm}` : cm.toFixed(1);
}

export function formatLocationSize(loc: Pick<ClientLocationInfo, "widthMm" | "heightMm" | "depthMm">): string {
  if (!loc.widthMm && !loc.heightMm && !loc.depthMm) return "size not recorded";
  const parts: string[] = [];
  if (loc.widthMm) parts.push(`W ${loc.widthMm} mm (${formatCm(loc.widthMm)} cm)`);
  if (loc.heightMm) parts.push(`H ${loc.heightMm} mm (${formatCm(loc.heightMm)} cm)`);
  if (loc.depthMm) parts.push(`D ${loc.depthMm} mm (${formatCm(loc.depthMm)} cm)`);
  return parts.join(" × ");
}

/** Compact prompt block for the currently selected job's client (margin, contacts, locations/sizes & site photo counts). */
export function formatClientContext(profile: ClientProfile | null): string {
  if (!profile) return "";
  const lines: string[] = [`Client: ${profile.name}`];
  if (typeof profile.marginPercent === "number" && Number.isFinite(profile.marginPercent)) {
    lines.push(`Default margin: ${profile.marginPercent}%`);
  }
  if (profile.contacts.length > 0) {
    lines.push("Contacts:");
    for (const c of profile.contacts.slice(0, 10)) {
      const details = [c.name, c.role ? `(${c.role})` : "", c.phone ? `tel ${c.phone}` : "", c.email].filter(Boolean).join(" · ");
      if (details) lines.push(`- ${details}`);
    }
  }
  if (profile.locations.length > 0) {
    lines.push("Saved locations and available spot sizes:");
    for (const loc of profile.locations.slice(0, 20)) {
      const place = [loc.place, loc.spot].filter(Boolean).join(" — ") || "Unnamed spot";
      const extras: string[] = [];
      if (loc.notes?.trim()) extras.push(`notes: ${loc.notes.trim()}`);
      if (loc.photoCount && loc.photoCount > 0) {
        extras.push(`${loc.photoCount} site ${loc.photoCount === 1 ? "photo" : "photos"}`);
      }
      const suffix = extras.length > 0 ? ` (${extras.join("; ")})` : "";
      lines.push(`- ${place}: ${formatLocationSize(loc)}${suffix}`);
    }
  }
  if (profile.unassignedPhotoCount && profile.unassignedPhotoCount > 0) {
    lines.push(
      `Unassigned location photos on file: ${profile.unassignedPhotoCount} ${profile.unassignedPhotoCount === 1 ? "photo" : "photos"}`,
    );
  }
  return `<client-context>\n${lines.join("\n")}\n</client-context>`;
}

/** Compact prompt block injecting active shop-wide & client-specific lessons learned from past mistakes. */
export function formatLessonsSection(lessons: StudioLesson[], clientName?: string): string {
  const active = lessons.filter((item) => item.status === "active" && item.rule.trim().length > 0);
  if (active.length === 0) return "";
  const shop = active.filter((item) => item.scope === "shop");
  const client = active.filter((item) => item.scope === "client");
  const blocks: string[] = [];
  if (shop.length > 0) {
    blocks.push(
      "Shop rules learned from past chats and mistakes (follow these strictly):",
      ...shop.map((item) => `- [${item.category}] ${item.rule}${item.mistake ? ` (past mistake: ${item.mistake})` : ""}`),
    );
  }
  if (client.length > 0) {
    blocks.push(
      `Client-specific lessons${clientName ? ` for ${clientName}` : ""}:`,
      ...client.map((item) => `- ${item.rule}${item.mistake ? ` (past mistake: ${item.mistake})` : ""}`),
    );
  }
  return `<learned-lessons>\n${blocks.join("\n")}\n</learned-lessons>`;
}

/** Concise guidance injected into job skills so direct client/history questions work naturally without breaking job workflows. */
export const STUDIO_LOOKUP_GUIDANCE = `<studio-memory>
You have live access to the studio database:
- lookupClient: look up any client's phone numbers, contacts, emails, saved locations, spot sizes, recent chats, and issued quotations. Use it when the user asks about a client, asks to price/build for a specific client location or spot size, or mentions a client not already in <client-context>.
- searchPastChats & readPastChat: search and read older studio chats to check how a similar job was built/priced or what mistakes happened before.
- saveLesson: save a reusable shop rule or client preference ONLY when the user explicitly asks you to remember a rule/preference or corrects a clear reusable mistake ("always…", "never…", "remember for next time…"). Do not save one-off measurements for a single job.
Direct questions: If the user is only asking for information from the database (a phone number, contact, location, spot size, past chat, or past quote) and NOT asking to price, draw, or edit a stand right now, answer their question directly and concisely using the lookup tools — do not start pricing, do not call askUser, and do not force a pricing/cut-list output format.
</studio-memory>`;

function normalizeRowLesson(row: Record<string, unknown>): StudioLesson {
  const scope: LessonScope = row.scope === "client" ? "client" : "shop";
  const category = (LESSON_CATEGORIES as readonly string[]).includes(String(row.category))
    ? (row.category as LessonCategory)
    : "general";
  const status = (LESSON_STATUSES as readonly string[]).includes(String(row.status))
    ? (row.status as LessonStatus)
    : "active";
  const source = (LESSON_SOURCES as readonly string[]).includes(String(row.source))
    ? (row.source as LessonSource)
    : "manual";
  return {
    id: String(row.id ?? ""),
    scope,
    clientId: typeof row.client_id === "string" ? row.client_id : null,
    clientName: typeof row.client_name === "string" ? row.client_name : "",
    category,
    mistake: typeof row.mistake === "string" ? row.mistake : "",
    rule: typeof row.rule === "string" ? row.rule : "",
    status,
    source,
    sourceChatId: typeof row.source_chat_id === "string" ? row.source_chat_id : null,
    createdAt: typeof row.created_at === "string" ? row.created_at : "",
    updatedAt: typeof row.updated_at === "string" ? row.updated_at : "",
  };
}

/** Load the open job's client profile (margin, contacts, locations & site photo counts) from Supabase. */
export async function loadActiveClientContext(
  gate: StudioGate,
  ref: { clientId?: string | null; clientName?: string | null },
): Promise<ClientProfile | null> {
  const trimmedName = ref.clientName?.trim() ?? "";
  let clientRow: { id: string; name: string; marginPercent: number } | null = null;

  const parseMargin = (val: unknown) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n * 10) / 10)) : 20;
  };

  if (isUuid(ref.clientId)) {
    const { data } = await gate.supabase
      .from("studio_clients")
      .select("id, name, margin_percent")
      .eq("id", ref.clientId)
      .maybeSingle();
    if (data) clientRow = { id: String(data.id), name: String(data.name), marginPercent: parseMargin(data.margin_percent) };
  }

  if (!clientRow && trimmedName) {
    const { data } = await gate.supabase
      .from("studio_clients")
      .select("id, name, margin_percent")
      .ilike("name", escapeIlike(trimmedName))
      .limit(1)
      .maybeSingle();
    if (data) clientRow = { id: String(data.id), name: String(data.name), marginPercent: parseMargin(data.margin_percent) };
  }

  if (!clientRow) {
    return trimmedName
      ? { id: "", name: trimmedName, ...(gate.canReadPrices ? { marginPercent: 20 } : {}), contacts: [], locations: [] }
      : null;
  }

  const [contactsRes, locationsRes, photosRes] = await Promise.all([
    gate.supabase.from("studio_client_contacts").select("name, role, phone, email").eq("client_id", clientRow.id),
    gate.supabase
      .from("studio_client_locations")
      .select("id, place, spot, width_mm, height_mm, depth_mm, notes")
      .eq("client_id", clientRow.id),
    gate.supabase.from("studio_client_photos").select("location_id").eq("client_id", clientRow.id),
  ]);

  const photoCountsByLoc = new Map<string, number>();
  let totalPhotos = 0;
  let unassignedPhotos = 0;
  for (const row of photosRes.data ?? []) {
    totalPhotos += 1;
    const lid = typeof row.location_id === "string" && row.location_id ? row.location_id : null;
    if (lid) photoCountsByLoc.set(lid, (photoCountsByLoc.get(lid) ?? 0) + 1);
    else unassignedPhotos += 1;
  }

  return {
    id: clientRow.id,
    name: clientRow.name,
    ...(gate.canReadPrices ? { marginPercent: clientRow.marginPercent } : {}),
    photoCount: totalPhotos,
    unassignedPhotoCount: unassignedPhotos,
    contacts: (contactsRes.data ?? []).map((c) => ({
      name: String(c.name ?? ""),
      role: String(c.role ?? ""),
      phone: String(c.phone ?? ""),
      email: String(c.email ?? ""),
    })),
    locations: (locationsRes.data ?? []).map((loc) => ({
      id: String(loc.id ?? ""),
      place: String(loc.place ?? ""),
      spot: String(loc.spot ?? ""),
      widthMm: Number(loc.width_mm) || 0,
      heightMm: Number(loc.height_mm) || 0,
      depthMm: Number(loc.depth_mm) || 0,
      notes: String(loc.notes ?? ""),
      photoCount: photoCountsByLoc.get(String(loc.id ?? "")) ?? 0,
    })),
  };
}

/** Fuzzy/token scorer for client lookup across name, contacts, phone, email, place, and spot. */
export function matchClients(profiles: ClientProfile[], rawQuery: string): ClientProfile[] {
  const folded = foldText(rawQuery.trim());
  if (!folded || folded === "*" || folded === "all") return profiles;
  const tokens = folded.split(/[^a-z0-9\p{L}\p{N}]+/iu).filter((tok) => tok.length >= 2);
  const digitsQuery = rawQuery.replace(/\D+/g, "");

  const scored = profiles
    .map((profile) => {
      const nameFold = foldText(profile.name);
      const contactsBlob = foldText(
        profile.contacts.map((c) => `${c.name} ${c.role} ${c.phone} ${c.email}`).join(" "),
      );
      const locationsBlob = foldText(profile.locations.map((l) => `${l.place} ${l.spot} ${l.notes ?? ""}`).join(" "));
      const fullBlob = `${nameFold} ${contactsBlob} ${locationsBlob}`;
      const phonesDigits = profile.contacts.map((c) => c.phone.replace(/\D+/g, "")).join(" ");

      let score = 0;
      if (nameFold === folded) score += 20;
      else if (nameFold.startsWith(folded)) score += 12;
      else if (nameFold.includes(folded)) score += 8;
      if (contactsBlob.includes(folded)) score += 7;
      if (locationsBlob.includes(folded)) score += 7;
      if (digitsQuery.length >= 4 && phonesDigits.includes(digitsQuery)) score += 10;

      if (tokens.length > 0) {
        let matchedTokens = 0;
        for (const tok of tokens) {
          if (nameFold.includes(tok)) {
            score += 4;
            matchedTokens += 1;
          } else if (fullBlob.includes(tok)) {
            score += 2.5;
            matchedTokens += 1;
          }
        }
        if (matchedTokens === tokens.length) score += 3;
      }

      return { profile, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.profile.name.localeCompare(b.profile.name));

  return scored.map((entry) => entry.profile);
}

/** Search clients in Supabase with full contacts, locations/sizes, recent chats, and issued quotations. */
export async function lookupClients(
  gate: StudioGate,
  input: { query?: string; clientId?: string; limit?: number },
): Promise<{ totalClients: number; clients: ClientLookupItem[] }> {
  const limit = Math.min(Math.max(input.limit ?? 8, 1), 25);

  const [clientsRes, contactsRes, locationsRes, photosRes] = await Promise.all([
    gate.supabase.from("studio_clients").select("id, name, margin_percent").order("name"),
    gate.supabase.from("studio_client_contacts").select("client_id, name, role, phone, email"),
    gate.supabase.from("studio_client_locations").select("id, client_id, place, spot, width_mm, height_mm, depth_mm, notes"),
    gate.supabase.from("studio_client_photos").select("client_id, location_id"),
  ]);

  const contactsByClient = new Map<string, ClientContactInfo[]>();
  for (const row of contactsRes.data ?? []) {
    const cid = String(row.client_id);
    const list = contactsByClient.get(cid) ?? [];
    list.push({
      name: String(row.name ?? ""),
      role: String(row.role ?? ""),
      phone: String(row.phone ?? ""),
      email: String(row.email ?? ""),
    });
    contactsByClient.set(cid, list);
  }

  const photosByClient = new Map<string, { total: number; unassigned: number }>();
  const photosByLocation = new Map<string, number>();
  for (const row of photosRes.data ?? []) {
    const cid = String(row.client_id);
    const stats = photosByClient.get(cid) ?? { total: 0, unassigned: 0 };
    stats.total += 1;
    const lid = typeof row.location_id === "string" && row.location_id ? row.location_id : null;
    if (lid) photosByLocation.set(lid, (photosByLocation.get(lid) ?? 0) + 1);
    else stats.unassigned += 1;
    photosByClient.set(cid, stats);
  }

  const locationsByClient = new Map<string, ClientLocationInfo[]>();
  for (const row of locationsRes.data ?? []) {
    const cid = String(row.client_id);
    const lid = String(row.id ?? "");
    const list = locationsByClient.get(cid) ?? [];
    list.push({
      id: lid,
      place: String(row.place ?? ""),
      spot: String(row.spot ?? ""),
      widthMm: Number(row.width_mm) || 0,
      heightMm: Number(row.height_mm) || 0,
      depthMm: Number(row.depth_mm) || 0,
      notes: String(row.notes ?? ""),
      photoCount: photosByLocation.get(lid) ?? 0,
    });
    locationsByClient.set(cid, list);
  }

  const allProfiles: ClientProfile[] = (clientsRes.data ?? []).map((row) => {
    const cid = String(row.id);
    const parsedMargin = Number(row.margin_percent);
    const marginPercent = Number.isFinite(parsedMargin) ? Math.min(100, Math.max(0, Math.round(parsedMargin * 10) / 10)) : 20;
    const photoStats = photosByClient.get(cid) ?? { total: 0, unassigned: 0 };
    return {
      id: cid,
      name: String(row.name ?? ""),
      ...(gate.canReadPrices ? { marginPercent } : {}),
      photoCount: photoStats.total,
      unassignedPhotoCount: photoStats.unassigned,
      contacts: contactsByClient.get(cid) ?? [],
      locations: locationsByClient.get(cid) ?? [],
    };
  });

  let matched: ClientProfile[];
  if (isUuid(input.clientId)) {
    matched = allProfiles.filter((p) => p.id === input.clientId);
  } else {
    matched = matchClients(allProfiles, input.query ?? "");
  }

  const picked = matched.slice(0, limit);
  if (picked.length === 0) {
    return { totalClients: allProfiles.length, clients: [] };
  }

  // Enrich matched clients with their recent chats & issued quotations (up to 6 each).
  const enrichTarget = picked.slice(0, 6);
  const enriched = await Promise.all(
    enrichTarget.map(async (profile): Promise<ClientLookupItem> => {
      const escaped = escapeIlike(profile.name);
      const [projById, projByName, quotesRes] = await Promise.all([
        gate.supabase
          .from("studio_projects")
          .select("id, title, updated_at, studio_chats(id, title, updated_at)")
          .eq("client_id", profile.id)
          .order("updated_at", { ascending: false })
          .limit(8),
        profile.name
          ? gate.supabase
              .from("studio_projects")
              .select("id, title, updated_at, studio_chats(id, title, updated_at)")
              .ilike("client_name", escaped)
              .order("updated_at", { ascending: false })
              .limit(8)
          : Promise.resolve({ data: [] }),
        profile.name
          ? gate.supabase.rpc("studio_list_quotations", {
              p_project_id: null,
              p_client_name: profile.name,
              p_mask_prices: !gate.canReadPrices,
            })
          : Promise.resolve({ data: [] }),
      ]);

      const seenChats = new Set<string>();
      const recentChats: ClientLookupItem["recentChats"] = [];
      for (const row of [...(projById.data ?? []), ...(projByName.data ?? [])]) {
        const chats = Array.isArray(row.studio_chats) ? row.studio_chats : row.studio_chats ? [row.studio_chats] : [];
        for (const ch of chats) {
          const id = String((ch as { id?: unknown }).id ?? "");
          if (!id || seenChats.has(id)) continue;
          seenChats.add(id);
          const title = String((ch as { title?: unknown }).title || row.title || "Untitled chat");
          const updatedAt = String((ch as { updated_at?: unknown }).updated_at || row.updated_at || "");
          recentChats.push({ chatId: id, title, updatedAt });
        }
      }
      recentChats.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

      const rawQuotes = Array.isArray(quotesRes.data) ? (quotesRes.data as Array<Record<string, unknown>>) : [];
      const quotations: ClientLookupItem["quotations"] = rawQuotes.slice(0, 8).map((q) => ({
        ref: String(q.ref || "Draft"),
        revision: Number(q.revision) || 1,
        title: String(q.title || "Quotation"),
        status: String(q.status || "draft"),
        grandTotalUsd: gate.canReadPrices && q.grand_total_cents != null
          ? Math.round(((Number(q.grand_total_cents) || 0) / 100) * 100) / 100
          : null,
        issuedAt: String(q.issued_at || q.created_at || ""),
      }));

      return {
        ...profile,
        recentChats: recentChats.slice(0, 6),
        quotations: quotations.slice(0, 6),
      };
    }),
  );

  // Append any remaining non-enriched profiles (if listing all clients)
  const rest: ClientLookupItem[] = picked.slice(6).map((p) => ({
    ...p,
    recentChats: [],
    quotations: [],
  }));

  return { totalClients: allProfiles.length, clients: [...enriched, ...rest] };
}

/** Search past chats and studio quotations via the existing Postgres studio_search RPC (RLS-safe). */
export async function searchPastChats(
  gate: StudioGate,
  input: { query?: string; clientName?: string; excludeChatId?: string; limit?: number },
): Promise<{ chats: PastChatHit[]; quotations: StudioQuotationHit[] }> {
  const query = (input.query ?? "").trim();
  const client = input.clientName?.trim() || null;
  const limit = Math.min(Math.max(input.limit ?? 8, 1), 16);

  const [chatRpc, quoteRpc] = await Promise.all([
    gate.supabase.rpc("studio_search", {
      p_query: query,
      p_scope: "chats",
      p_client: client,
      p_limit: limit + 2,
      p_mask_prices: !gate.canReadPrices,
    }),
    gate.supabase.rpc("studio_search", {
      p_query: query,
      p_scope: "quotations",
      p_client: client,
      p_limit: 6,
      p_mask_prices: !gate.canReadPrices,
    }),
  ]);

  const chats: PastChatHit[] = [];
  if (!chatRpc.error && Array.isArray(chatRpc.data)) {
    for (const row of chatRpc.data as Array<Record<string, unknown>>) {
      const id = String(row.id ?? "");
      if (!id || id === input.excludeChatId) continue;
      const meta = (row.meta ?? {}) as Record<string, unknown>;
      const msgCount = Number(meta.messageCount) || 0;
      if (msgCount === 0) continue;
      const rawSnippet = String(row.snippet || "").trim();
      chats.push({
        chatId: id,
        projectId: String(meta.projectId ?? ""),
        title: String(row.title || "Untitled chat"),
        clientName: String(meta.clientName || row.subtitle || ""),
        mode: String(meta.mode || "quote"),
        messageCount: msgCount,
        updatedAt: String(row.updated_at || ""),
        snippet: gate.canReadPrices ? rawSnippet : redactPriceText(rawSnippet),
      });
      if (chats.length >= limit) break;
    }
  }

  const quotations: StudioQuotationHit[] = [];
  if (!quoteRpc.error && Array.isArray(quoteRpc.data)) {
    for (const row of quoteRpc.data as Array<Record<string, unknown>>) {
      const meta = (row.meta ?? {}) as Record<string, unknown>;
      const rawSnippet = String(row.snippet || "").trim();
      quotations.push({
        ref: String(meta.ref || "Draft"),
        revision: Number(meta.revision) || 1,
        status: String(meta.status || "draft"),
        title: String(row.title || "Quotation"),
        clientName: String(meta.clientName || row.subtitle || ""),
        grandTotalUsd: gate.canReadPrices && meta.grandTotalCents != null
          ? Math.round(((Number(meta.grandTotalCents) || 0) / 100) * 100) / 100
          : null,
        issuedAt: String(row.updated_at || ""),
        chatId: typeof meta.chatId === "string" ? meta.chatId : null,
        snippet: gate.canReadPrices ? rawSnippet : redactPriceText(rawSnippet),
      });
    }
  }

  return { chats, quotations };
}

/** Pure formatter turning raw UIMessage[] into a compact, readable conversation digest for LLM memory/inspection. */
export function formatChatTranscript(messages: UIMessage[], maxChars = 9000): string {
  const lines: string[] = [];

  for (const msg of messages) {
    if (msg.role !== "user" && msg.role !== "assistant") continue;
    const roleLabel = msg.role === "user" ? "USER" : "ASSISTANT";
    const turnBits: string[] = [];

    for (const part of msg.parts ?? []) {
      if (!part || typeof part !== "object") continue;
      const p = part as Record<string, unknown>;
      if (p.type === "text" && typeof p.text === "string" && p.text.trim()) {
        turnBits.push(p.text.trim());
      } else if (p.type === "file") {
        const name = typeof p.filename === "string" && p.filename.trim() ? p.filename.trim() : "attachment";
        turnBits.push(`[attached file: ${name}]`);
      } else if (typeof p.type === "string" && p.type.startsWith("tool-")) {
        const toolName = p.type.slice(5);
        if (toolName === "askUser") {
          const input = p.input as { questions?: Array<{ id?: string; prompt?: string; options?: Array<{ id?: string; label?: string }> }> } | undefined;
          const output = p.output as { answers?: Array<{ id?: string; selected?: string[]; custom?: string }>; skipped?: boolean } | undefined;
          if (input?.questions?.length) {
            const qaLines = input.questions.map((q) => {
              const ans = output?.answers?.find((a) => a.id === q.id);
              const selectedLabels = (ans?.selected ?? []).map((sel) => {
                const opt = q.options?.find((o) => o.id === sel);
                return opt?.label ?? sel;
              });
              const answerText = [
                ...selectedLabels,
                ans?.custom?.trim() ? `custom: ${ans.custom.trim()}` : "",
              ]
                .filter(Boolean)
                .join(", ");
              return `  Q: ${q.prompt ?? ""} -> A: ${answerText || (output?.skipped ? "skipped" : "unanswered")}`;
            });
            turnBits.push(`[askUser]\n${qaLines.join("\n")}`);
          }
        } else if (toolName === "inspect") {
          const output = p.output as { inspection?: { summary?: string; findings?: Array<{ severity?: string; problem?: string; fix?: string }> } } | undefined;
          const findings = output?.inspection?.findings ?? [];
          if (findings.length > 0) {
            const summary = findings
              .slice(0, 6)
              .map((f) => `  - (${f.severity ?? "check"}) ${f.problem ?? ""}${f.fix ? ` -> fix: ${f.fix}` : ""}`)
              .join("\n");
            turnBits.push(`[foreman check: ${findings.length} findings]\n${summary}`);
          } else if (output?.inspection?.summary) {
            turnBits.push(`[foreman check: ${output.inspection.summary}]`);
          }
        } else if (toolName === "editCosts") {
          const output = p.output as { done?: string[] } | undefined;
          if (output?.done?.length) {
            turnBits.push(`[edited costs: ${output.done.slice(0, 8).join("; ")}]`);
          }
        } else if (toolName === "updateParts" || toolName === "removeParts") {
          const output = p.output as { changed?: string[]; removed?: string[] } | undefined;
          const details = [...(output?.changed ?? []).slice(0, 6), ...(output?.removed ?? []).slice(0, 4)];
          if (details.length > 0) {
            turnBits.push(`[${toolName}: ${details.join("; ")}]`);
          }
        } else if (toolName === "priceBoards" || toolName === "suggestCosts") {
          const output = p.output as { totalCents?: number; note?: string; error?: string } | undefined;
          if (output?.error) {
            turnBits.push(`[${toolName} error: ${output.error}]`);
          } else if (typeof output?.totalCents === "number") {
            turnBits.push(`[${toolName}: $${(output.totalCents / 100).toFixed(2)}]`);
          }
        }
      }
    }

    if (turnBits.length > 0) {
      lines.push(`${roleLabel}: ${turnBits.join("\n")}`);
    }
  }

  const full = lines.join("\n\n");
  if (full.length <= maxChars) return full;

  // Keep the opening brief AND the ending turns (where corrections & final decisions usually happen).
  const headBudget = Math.floor(maxChars * 0.35);
  const tailBudget = maxChars - headBudget - 60;
  return `${full.slice(0, headBudget)}\n\n[…middle of long chat trimmed…]\n\n${full.slice(-tailBudget)}`;
}

/** Load one past chat and return a clean, compact digest of what happened in it. */
export async function readPastChat(gate: StudioGate, chatId: string): Promise<PastChatDigest | null> {
  if (!isUuid(chatId)) return null;
  const { data: chatRow, error } = await gate.supabase
    .from("studio_chats")
    .select(
      "id, title, mode, messages, updated_at, studio_projects(id, title, client_name, source_kind, document, costing)",
    )
    .eq("id", chatId)
    .maybeSingle();

  if (error || !chatRow) return null;

  const projectRaw = Array.isArray(chatRow.studio_projects) ? chatRow.studio_projects[0] : chatRow.studio_projects;
  const project = projectRaw as
    | {
        id: string;
        title?: string;
        client_name?: string;
        source_kind?: string;
        document?: unknown;
        costing?: unknown;
      }
    | null
    | undefined;

  const opened = project ? openDesignDocument(project.document) : null;
  const doc = opened?.status === "ready" ? opened.document : null;
  const costing = project ? readCosting(project.costing) : null;

  const quotesRes = project?.id
    ? await gate.supabase.rpc("studio_list_quotations", {
        p_project_id: project.id,
        p_client_name: null,
        p_mask_prices: !gate.canReadPrices,
      })
    : { data: [] };

  const messages = Array.isArray(chatRow.messages) ? (chatRow.messages as UIMessage[]) : [];
  let transcript = formatChatTranscript(messages, 9000);
  if (!gate.canReadPrices) transcript = redactPriceText(transcript);

  // Append a compact summary of final cost extras if present
  if (costing && costing.extras.length > 0) {
    const costSummary = costing.extras
      .slice(0, 20)
      .map((line) =>
        gate.canReadPrices
          ? `- ${line.description}: ${line.quantity} ${line.unit} × $${(line.unitCents / 100).toFixed(2)}`
          : `- ${line.description}: ${line.quantity} ${line.unit} (${PRICE_DASH})`,
      )
      .join("\n");
    transcript = `${transcript}\n\nFINAL COST LINES (${costing.extras.length}):\n${costSummary}`.trim();
  }

  const rawQuotes = Array.isArray(quotesRes.data) ? (quotesRes.data as Array<Record<string, unknown>>) : [];
  return {
    chatId: String(chatRow.id),
    title: String(chatRow.title || project?.title || "Untitled chat"),
    clientName: String(project?.client_name || ""),
    mode: String(chatRow.mode || "quote"),
    sourceKind: String(project?.source_kind || "description"),
    updatedAt: String(chatRow.updated_at || ""),
    partCount: doc?.parts.length ?? 0,
    assembled: Boolean(doc?.assembled),
    quotations: rawQuotes.slice(0, 6).map((q) => ({
      ref: String(q.ref || "Draft"),
      revision: Number(q.revision) || 1,
      status: String(q.status || "draft"),
      title: String(q.title || "Quotation"),
      grandTotalUsd: gate.canReadPrices && q.grand_total_cents != null
        ? Math.round(((Number(q.grand_total_cents) || 0) / 100) * 100) / 100
        : null,
    })),
    transcript,
  };
}

/** Load active shop lessons (relevant to the current skill) + active client lessons. Gracefully returns [] if unmigrated. */
export async function loadRelevantLessons(
  gate: StudioGate,
  input: { skill: string; clientId?: string | null; clientName?: string | null },
): Promise<StudioLesson[]> {
  try {
    const { data, error } = await gate.supabase
      .from("studio_lessons")
      .select("*")
      .eq("status", "active")
      .order("updated_at", { ascending: false })
      .limit(80);
    if (error || !Array.isArray(data)) return [];

    const all = data.map((row) => normalizeRowLesson(row as Record<string, unknown>));
    const wantedName = foldText(input.clientName?.trim() ?? "");

    const skillCategories = new Set<LessonCategory>(["general"]);
    if (input.skill === "pricing") skillCategories.add("pricing");
    else if (input.skill === "cut_list") {
      skillCategories.add("cut_list");
      skillCategories.add("pricing");
    } else if (input.skill === "assemble") {
      skillCategories.add("assembly");
      skillCategories.add("cut_list");
    } else if (input.skill === "check") {
      skillCategories.add("check");
      skillCategories.add("cut_list");
      skillCategories.add("assembly");
    } else if (input.skill === "assistant") {
      for (const c of LESSON_CATEGORIES) skillCategories.add(c);
    }

    const shopLessons = all
      .filter((lesson) => lesson.scope === "shop" && skillCategories.has(lesson.category))
      .slice(0, 25);

    const clientLessons = all
      .filter((lesson) => {
        if (lesson.scope !== "client") return false;
        if (input.clientId && lesson.clientId === input.clientId) return true;
        if (wantedName && lesson.clientName && foldText(lesson.clientName) === wantedName) return true;
        return false;
      })
      .slice(0, 15);

    return [...shopLessons, ...clientLessons];
  } catch {
    return [];
  }
}

/** Save a new lesson into studio_lessons with simple deduplication. */
export async function saveLessonRecord(
  gate: StudioGate,
  input: {
    scope: LessonScope;
    clientId?: string | null;
    clientName?: string | null;
    category: LessonCategory;
    mistake?: string;
    rule: string;
    status: LessonStatus;
    source: LessonSource;
    sourceChatId?: string | null;
  },
): Promise<{ ok: true; lesson: StudioLesson; duplicate?: boolean } | { ok: false; error: string }> {
  const rule = input.rule.trim().slice(0, 500);
  const mistake = (input.mistake ?? "").trim().slice(0, 400);
  if (rule.length < 6) {
    return { ok: false, error: "Lesson rule is too short." };
  }

  let clientId = isUuid(input.clientId) ? input.clientId : null;
  let clientName = (input.clientName ?? "").trim().slice(0, 120);

  if (input.scope === "client" && !clientId && clientName) {
    const { data: foundClient } = await gate.supabase
      .from("studio_clients")
      .select("id, name")
      .ilike("name", escapeIlike(clientName))
      .limit(1)
      .maybeSingle();
    if (foundClient) {
      clientId = String(foundClient.id);
      clientName = String(foundClient.name);
    }
  } else if (input.scope === "client" && clientId && !clientName) {
    const { data: foundClient } = await gate.supabase
      .from("studio_clients")
      .select("name")
      .eq("id", clientId)
      .maybeSingle();
    if (foundClient?.name) clientName = String(foundClient.name);
  }

  // Deduplicate against existing active or draft lessons with the same normalized rule text.
  const { data: existing } = await gate.supabase
    .from("studio_lessons")
    .select("*")
    .in("status", ["active", "draft"])
    .eq("scope", input.scope)
    .limit(120);

  const foldedRule = foldText(rule);
  const dup = (existing ?? []).find((row) => {
    const rowRule = foldText(String(row.rule ?? ""));
    if (rowRule !== foldedRule && !(rowRule.length > 20 && (rowRule.includes(foldedRule) || foldedRule.includes(rowRule)))) {
      return false;
    }
    if (input.scope === "client") {
      return foldText(String(row.client_name ?? "")) === foldText(clientName);
    }
    return true;
  });

  if (dup) {
    return { ok: true, lesson: normalizeRowLesson(dup as Record<string, unknown>), duplicate: true };
  }

  const { data, error } = await gate.supabase
    .from("studio_lessons")
    .insert({
      scope: input.scope,
      client_id: input.scope === "client" ? clientId : null,
      client_name: input.scope === "client" ? clientName : "",
      category: input.category,
      mistake,
      rule,
      status: input.status,
      source: input.source,
      source_chat_id: isUuid(input.sourceChatId) ? input.sourceChatId : null,
    })
    .select("*")
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message ?? "Could not save lesson." };
  }

  return { ok: true, lesson: normalizeRowLesson(data as Record<string, unknown>) };
}

/** List all lessons for the Settings UI (excluding nothing except optional status filter). */
export async function listAllLessons(gate: StudioGate): Promise<StudioLesson[]> {
  const { data, error } = await gate.supabase
    .from("studio_lessons")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error || !Array.isArray(data)) return [];
  return data.map((row) => normalizeRowLesson(row as Record<string, unknown>));
}
