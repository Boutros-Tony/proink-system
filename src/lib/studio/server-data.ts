import type { UIMessage } from "ai";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { readCosting } from "@/lib/systems/costing";
import { defaultPriceBook, readPriceBook, type PriceBook } from "@/lib/systems/materials";
import {
  PREVIEW_ROLE_COOKIE,
  redactPriceText,
  resolveEffectiveAccess,
  stripPriceBookPrices,
  stripToolOutputPrices,
  type EffectiveAccess,
} from "@/lib/studio/permissions";
import { readStoredFileLink, storedFileFailure } from "@/lib/studio/stored-files";
import { mergeTranscript, slimTranscript } from "@/lib/studio/transcript";

export async function requireStudio() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  const { data: profile } = await supabase.from("studio_profiles").select("role").eq("id", data.user.id).maybeSingle();
  if (!profile) return null;
  const cookieStore = await cookies();
  const previewCookie = cookieStore.get(PREVIEW_ROLE_COOKIE)?.value ?? null;
  const email = data.user.email ?? "";
  const access: EffectiveAccess = resolveEffectiveAccess({
    realRole: typeof profile.role === "string" ? profile.role : null,
    email,
    previewCookie,
  });
  return {
    supabase,
    userId: data.user.id,
    email,
    ...access,
  };
}

type MaterialRow = {
  id: string;
  name: string;
  piece: PriceBook["materials"][number]["piece"];
  unit: "board" | "m2";
  price_cents: number;
  board_width_mm: number | null;
  board_height_mm: number | null;
  thickness_mm: number | null;
  waste_percent: number;
};

type ItemRow = { id: string; name: string; group: PriceBook["items"][number]["group"]; unit: string; price_cents: number };

type PriceBookRpcPayload = {
  pricesHidden?: boolean;
  materials?: MaterialRow[];
  items?: ItemRow[];
  catalog?: Record<string, number>;
  rules?: unknown;
};

function buildPriceBookFromRows(input: {
  materials: MaterialRow[];
  items: ItemRow[];
  catalog: Record<string, number>;
  rules: unknown;
  hidePrices: boolean;
}): PriceBook {
  if (!input.materials.length && !input.items.length) {
    const starter = defaultPriceBook();
    return input.hidePrices ? stripPriceBookPrices(starter) : starter;
  }
  const book = readPriceBook({
    version: 1,
    starter: 2,
    materials: input.materials.map((row) => ({
      id: row.id,
      name: row.name,
      piece: row.piece,
      unit: row.unit,
      priceCents: input.hidePrices ? 0 : row.price_cents,
      ...(row.board_width_mm ? { boardWidthMm: Number(row.board_width_mm) } : {}),
      ...(row.board_height_mm ? { boardHeightMm: Number(row.board_height_mm) } : {}),
      ...(row.thickness_mm ? { thicknessMm: Number(row.thickness_mm) } : {}),
      wastePercent: Number(row.waste_percent),
    })),
    items: input.items.map((row) => ({
      id: row.id,
      name: row.name,
      group: row.group,
      unit: row.unit,
      priceCents: input.hidePrices ? 0 : row.price_cents,
    })),
    catalog: input.hidePrices ? {} : input.catalog,
    rules: input.rules,
  });
  return input.hidePrices ? stripPriceBookPrices(book) : book;
}

/**
 * The shop's catalog & prices from the database.
 * When the caller cannot read prices (or is previewing as Team), prices are always stripped
 * while board sizes, item names/units, and workshop finishing rules remain intact.
 */
export async function loadShopPriceBook(existingGate?: StudioGate): Promise<PriceBook> {
  const gate = existingGate ?? (await requireStudio());
  if (!gate) return stripPriceBookPrices(defaultPriceBook());
  const hidePrices = !gate.canReadPrices;

  const rpc = await gate.supabase.rpc("studio_get_price_book", { p_mask_prices: hidePrices });
  if (!rpc.error && rpc.data && typeof rpc.data === "object") {
    const payload = rpc.data as PriceBookRpcPayload;
    return buildPriceBookFromRows({
      materials: Array.isArray(payload.materials) ? payload.materials : [],
      items: Array.isArray(payload.items) ? payload.items : [],
      catalog: payload.catalog && typeof payload.catalog === "object" ? payload.catalog : {},
      rules: payload.rules,
      hidePrices: hidePrices || Boolean(payload.pricesHidden),
    });
  }

  // Fallback for an unmigrated database.
  const [materials, items, catalog, rules] = await Promise.all([
    gate.supabase.from("studio_materials").select("*"),
    gate.supabase.from("studio_price_items").select("*"),
    gate.supabase.from("studio_catalog_prices").select("*"),
    gate.supabase.from("studio_settings").select("value").eq("key", "shop_rules").maybeSingle(),
  ]);
  const prices: Record<string, number> = {};
  for (const row of catalog.data ?? []) prices[row.sku as string] = row.price_cents as number;
  return buildPriceBookFromRows({
    materials: (materials.data ?? []) as MaterialRow[],
    items: (items.data ?? []) as ItemRow[],
    catalog: prices,
    rules: rules.data?.value,
    hidePrices,
  });
}

/**
 * Keep the job's design and its own price edits.
 * Uses studio_save_project_work so non-price roles (and Preview as Team) never overwrite saved
 * prices/margins and automatically hydrate real shop prices for brand-new ref-linked extras.
 */
export async function saveProjectWork(projectId: string, document: unknown, costing: unknown, existingGate?: StudioGate) {
  const gate = existingGate ?? (await requireStudio());
  if (!gate) return null;
  const cleanCosting = readCosting(costing);
  const rpc = await gate.supabase.rpc("studio_save_project_work", {
    p_project_id: projectId,
    p_document: document,
    p_costing: cleanCosting,
    p_mask_prices: !gate.canReadPrices,
  });
  if (!rpc.error && Array.isArray(rpc.data) && rpc.data[0]) {
    const row = rpc.data[0] as { id: string; client_id: string | null; client_name: string | null };
    return {
      id: String(row.id),
      clientId: typeof row.client_id === "string" ? row.client_id : null,
      clientName: typeof row.client_name === "string" ? row.client_name : "",
    };
  }
  if (!gate.canReadPrices) return null;

  const { data, error } = await gate.supabase
    .from("studio_projects")
    .update({ document, costing: cleanCosting, updated_at: new Date().toISOString() })
    .eq("id", projectId)
    .select("id, client_id, client_name");
  const row = !error && data?.[0] ? data[0] : null;
  if (!row) return null;
  return {
    id: String(row.id),
    clientId: typeof row.client_id === "string" ? row.client_id : null,
    clientName: typeof row.client_name === "string" ? row.client_name : "",
  };
}

export type StudioGate = NonNullable<Awaited<ReturnType<typeof requireStudio>>>;

/** Checked this often for the Stop button while a reply runs. */
const STOP_CHECK_MS = 1500;

/**
 * One reply, run and stored on the server. The chat, the drawing, and the costs are saved after every step,
 * so a reload or a closed tab loses nothing, and the reply keeps going until it ends or the user presses Stop.
 * Saves run one after another.
 */
export function chatRun(gate: StudioGate, input: { chatId: string; projectId: string; files: Record<string, string> }) {
  const images = new Map<string, Promise<string | null>>();
  let queue: Promise<void> = Promise.resolve();
  let timer: ReturnType<typeof setInterval> | null = null;
  const chat = () => gate.supabase.from("studio_chats");

  function storeImage(dataUrl: string, key: string) {
    const known = images.get(key);
    if (known) return known;
    const stored = (async () => {
      const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (!match) return null;
      const path = `${input.projectId}/${crypto.randomUUID()}.png`;
      const { error } = await gate.supabase.storage.from("studio-simulations").upload(path, Buffer.from(match[2], "base64"), { contentType: match[1] });
      if (error) return null;
      await gate.supabase.from("studio_projects").update({ simulation_path: path }).eq("id", input.projectId);
      return path;
    })();
    images.set(key, stored);
    return stored;
  }

  async function write(messages: UIMessage[], work?: { document: unknown; costing: unknown }) {
    const { data: row, error } = await chat().select("messages").eq("id", input.chatId).eq("project_id", input.projectId).maybeSingle();
    if (error || !row) return;
    const stored = Array.isArray(row.messages) ? (row.messages as UIMessage[]) : [];
    const slim = await slimTranscript(messages, input.files, storeImage);
    const now = new Date().toISOString();
    // Preserve stored messages untouched for older messages if we are in price-masked mode:
    // mergeTranscript keeps older messages by id from `stored` when their index matches or appends new ones.
    const nextMessages = !gate.canReadPrices
      ? mergePreservingStoredHistory(stored, slim)
      : mergeTranscript(stored, slim);
    const update = await chat().update({ messages: nextMessages, updated_at: now }).eq("id", input.chatId);
    if (update.error) console.error("The chat could not be saved", update.error.message);
    if (work) {
      const saved = await saveProjectWork(input.projectId, work.document, work.costing, gate);
      if (!saved) console.error("The job could not be saved");
    }
  }

  function save(messages: UIMessage[], work?: { document: unknown; costing: unknown }) {
    queue = queue.then(() => write(messages, work)).catch((error: unknown) => console.error("The chat could not be saved", error));
    return queue;
  }

  /** Mark the chat as working, and end the reply when the user presses Stop, from this tab or any other. */
  async function start(onStop: () => void) {
    await chat().update({ run_started_at: new Date().toISOString(), run_stop: false }).eq("id", input.chatId);
    timer = setInterval(async () => {
      const { data } = await chat().select("run_stop").eq("id", input.chatId).maybeSingle();
      if (data?.run_stop) {
        stopWatching();
        onStop();
      }
    }, STOP_CHECK_MS);
  }

  function stopWatching() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  /** The reply is over: after everything queued is stored, the chat is no longer working. */
  async function finish() {
    stopWatching();
    await queue;
    await chat().update({ run_started_at: null, run_stop: false }).eq("id", input.chatId);
  }

  return { save, start, finish };
}

/**
 * When a price-masked user continues an existing manager chat, keep the unredacted stored versions
 * of historical messages (matched by id) so the manager's original transcript is never overwritten
 * with redacted dashes, while saving the new turns normally.
 */
function mergePreservingStoredHistory(stored: UIMessage[], incoming: UIMessage[]): UIMessage[] {
  const storedById = new Map(stored.map((msg) => [msg.id, msg]));
  const lastIncomingId = incoming.at(-1)?.id;
  const restored = incoming.map((msg) => {
    if (msg.id === lastIncomingId) return msg;
    return storedById.get(msg.id) ?? msg;
  });
  return mergeTranscript(stored, restored);
}

/** Redact prices from UIMessages before feeding historical context to the LLM for a non-price user. */
export function redactMessagesForPriceHidden(messages: UIMessage[]): UIMessage[] {
  return messages.map((message) => ({
    ...message,
    parts: message.parts.map((part) => {
      if (part.type === "text" && typeof part.text === "string") {
        return { ...part, text: redactPriceText(part.text) };
      }
      if (part.type.startsWith("tool-")) {
        const record = part as Record<string, unknown>;
        return {
          ...record,
          ...("input" in record ? { input: stripToolOutputPrices(record.input) } : {}),
          ...("output" in record ? { output: stripToolOutputPrices(record.output) } : {}),
        } as UIMessage["parts"][number];
      }
      return part;
    }),
  }));
}

/** Ask the reply running on a chat to stop. The server ends it at its next check. */
export async function requestStop(chatId: string) {
  const gate = await requireStudio();
  if (!gate) return false;
  const { error } = await gate.supabase.from("studio_chats").update({ run_stop: true }).eq("id", chatId).not("run_started_at", "is", null);
  return !error;
}

/**
 * Turn stored file links back into data the model can read.
 * `gate` is the client already checked for this request, so sign-in is not looked up again.
 * A link that cannot be read is removed and named in `failed`, instead of being left as sb://.
 */
export async function expandStoredFiles(
  messages: UIMessage[],
  gate?: StudioGate,
): Promise<{ messages: UIMessage[]; failed: string[]; status: 400 | 502 | null }> {
  const resolved = gate ?? (await requireStudio());
  if (!resolved) return { messages, failed: [], status: null };
  const failed: string[] = [];
  let status: 400 | 502 | null = null;
  function note(name: string, next: 400 | 502) {
    if (!failed.includes(name)) failed.push(name);
    if (status !== 502) status = next;
  }
  const expanded = await Promise.all(
    messages.map(async (message) => ({
      ...message,
      parts: (
        await Promise.all(
          message.parts.map(async (part) => {
            if (part.type !== "file" || !part.url?.startsWith("sb://")) return part;
            const name = part.filename?.trim() || "attachment";
            const link = readStoredFileLink(part.url);
            if (!link) {
              note(name, 400);
              return null;
            }
            try {
              const { data, error } = await resolved.supabase.storage.from(link.bucket).download(link.path);
              const problem = storedFileFailure({ error, bytes: data?.size ?? null });
              if (problem || !data) {
                note(name, problem ?? 400);
                return null;
              }
              const bytes = Buffer.from(await data.arrayBuffer());
              const media = part.mediaType || "application/octet-stream";
              return { ...part, url: `data:${media};base64,${bytes.toString("base64")}` };
            } catch {
              note(name, 502);
              return null;
            }
          }),
        )
      ).filter((part) => part != null),
    })),
  );
  return { messages: expanded, failed, status };
}

/** Load stored messages for a chat so the server can rehydrate provider metadata stripped from UI payloads. */
export async function loadStoredChatMessages(gate: StudioGate, chatId: string, projectId: string): Promise<UIMessage[]> {
  const { data, error } = await gate.supabase
    .from("studio_chats")
    .select("messages")
    .eq("id", chatId)
    .eq("project_id", projectId)
    .maybeSingle();
  if (error || !data || !Array.isArray(data.messages)) return [];
  const raw = data.messages as UIMessage[];
  return gate.canReadPrices ? raw : redactMessagesForPriceHidden(raw);
}

/**
 * Load the project's latest generated simulation as a data URL so Pricing, Cut List, Assemble 3D,
 * and Production Check can see a stand that started in the Simulation skill.
 */
export async function loadProjectSimulation(gate: StudioGate, projectId: string): Promise<string | null> {
  const { data: row } = await gate.supabase.from("studio_projects").select("simulation_path").eq("id", projectId).maybeSingle();
  const storagePath = typeof row?.simulation_path === "string" && row.simulation_path ? row.simulation_path : null;
  if (!storagePath) return null;
  try {
    const { data, error } = await gate.supabase.storage.from("studio-simulations").download(storagePath);
    if (error || !data || data.size === 0 || data.size > 12 * 1024 * 1024) return null;
    const bytes = Buffer.from(await data.arrayBuffer());
    const media = data.type?.startsWith("image/") ? data.type : "image/png";
    return `data:${media};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}
