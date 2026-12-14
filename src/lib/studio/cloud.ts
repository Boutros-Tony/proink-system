import type { UIMessage } from "ai";
import { readManualConfig, type ManualQuoteConfig } from "@/lib/manual-pricing/schema";
import { createClient } from "@/lib/supabase/client";
import { applyCosting, designKey, readCosting, type Costing } from "@/lib/systems/costing";
import { readPriceBook, type PriceBook, type PriceItem } from "@/lib/systems/materials";
import { createEmptyDesign } from "@/lib/systems/modular/patch";
import { openDesignDocument, type DesignDocument } from "@/lib/systems/modular/schema";
import { quoteTotals, sellCents, withMargin } from "@/lib/systems/sections";
import { installAssets, localAssets, onAssetSaved, type StudioAsset } from "./assets";
import { isPriceHidden } from "./access";
import { clampClientMargin, getClients, replaceClients, subscribeClients, type Client } from "./clients";
import { getCosting, setCosting, subscribeCosting } from "./costing";
import { getJob, setJob, subscribeJob, type SourceKind } from "./job";
import { getBooth, replaceBooth, subscribeBooth } from "./local-booth";
import { installMeshes, localMeshes, onMeshSaved, type StoredMesh } from "./meshes";
import { stripCostingPrices, stripDocumentPrices, stripPriceBookPrices } from "./permissions";
import { getPriceBook, setPriceBook, subscribePriceBook } from "./price-book";
import { clearSimulation, setSimulation } from "./simulation";
import { readStoredFileLink } from "./stored-files";

export type ChatMode = "quote" | "design" | "image";

export type SavedJob = {
  projectId: string;
  chatId: string;
  title: string;
  mode: ChatMode;
  sourceKind: SourceKind;
  clientId: string | null;
  clientName: string;
  margin: number;
  document: DesignDocument;
  costing: Costing;
  messages: UIMessage[];
  simulationPath: string | null;
  updatedAt: string;
  /** A reply is still being written on the server. */
  running: boolean;
  /** Lightweight sidebar summary flags (available even before full document/costing are fetched). */
  hasPrice: boolean;
  hasParts: boolean;
  hasWalls: boolean;
  assembled: boolean;
  partCount: number;
  /** True once this job's full document & costing have been loaded from studio_projects. */
  loadedWork: boolean;
  /** True once this chat's messages have been loaded from studio_chats. */
  loadedMessages: boolean;
};

export type JobLoadState = {
  /** Fetching document & costing for the open conversation in the background. */
  workLoading: boolean;
  /** Resolving signed URL for the open conversation's simulation render. */
  simulationLoading: boolean;
  /** Downloading missing imported 3D meshes for the open design. */
  meshesLoading: boolean;
};

const SERVER_JOB_LOAD_STATE: JobLoadState = { workLoading: false, simulationLoading: false, meshesLoading: false };
let jobLoadState: JobLoadState = SERVER_JOB_LOAD_STATE;
const jobLoadListeners = new Set<() => void>();

export function getJobLoadState(): JobLoadState {
  return jobLoadState;
}

export function getServerJobLoadState(): JobLoadState {
  return SERVER_JOB_LOAD_STATE;
}

export function subscribeJobLoadState(listener: () => void) {
  jobLoadListeners.add(listener);
  return () => {
    jobLoadListeners.delete(listener);
  };
}

export function setJobLoadState(patch: Partial<JobLoadState>) {
  const next: JobLoadState = {
    workLoading: patch.workLoading ?? jobLoadState.workLoading,
    simulationLoading: patch.simulationLoading ?? jobLoadState.simulationLoading,
    meshesLoading: patch.meshesLoading ?? jobLoadState.meshesLoading,
  };
  if (
    next.workLoading === jobLoadState.workLoading &&
    next.simulationLoading === jobLoadState.simulationLoading &&
    next.meshesLoading === jobLoadState.meshesLoading
  ) {
    return;
  }
  jobLoadState = next;
  jobLoadListeners.forEach((listener) => listener());
}

/** A reply can run up to Vercel's 300s maxDuration. A mark older than this was left by a server that stopped, so it is ignored. */
const RUN_WINDOW_MS = 310_000;

function isRunning(startedAt: string | null | undefined) {
  if (!startedAt) return false;
  return Date.now() - new Date(startedAt).getTime() < RUN_WINDOW_MS;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let applying = false;
/** Design and cost saves start only after a job's real work is on screen, so an empty placeholder never overwrites a saved job. */
let savesLive = false;
let started = false;
let projectId: string | null = null;
let chatId: string | null = null;
const designStamps = new Map<string, string>();
let cloudError: string | null = null;
const cloudListeners = new Set<() => void>();

export function getCloudError() {
  return cloudError;
}

export function subscribeCloudError(listener: () => void) {
  cloudListeners.add(listener);
  return () => cloudListeners.delete(listener);
}

const files = new Map<string, string>();
const pending = new Map<string, () => Promise<void>>();
const timers = new Map<string, number>();

export function getActiveProjectId() {
  return projectId;
}

export function getActiveChatId() {
  return chatId;
}

export function setActiveJob(next: { projectId: string; chatId: string }) {
  projectId = next.projectId;
  chatId = next.chatId;
}

export function noteFile(filename: string, path: string) {
  files.set(filename, path);
}

function apply(run: () => void) {
  applying = true;
  try {
    run();
  } finally {
    applying = false;
  }
}

function schedule(key: string, run: () => Promise<void>, wait = 800) {
  pending.set(key, run);
  window.clearTimeout(timers.get(key));
  timers.set(key, window.setTimeout(() => void runPending(key), wait));
}

async function runPending(key: string) {
  const run = pending.get(key);
  pending.delete(key);
  if (run) await run().catch(fail);
}

export function cancelScheduled(key: string) {
  pending.delete(key);
  const timer = timers.get(key);
  if (timer !== undefined) window.clearTimeout(timer);
  timers.delete(key);
}

export async function flushCloud() {
  const runs = [...pending.entries()];
  pending.clear();
  for (const [key, run] of runs) {
    window.clearTimeout(timers.get(key));
    timers.delete(key);
    await run().catch(fail);
  }
}

/** Flush queued saves in the background without blocking chat switches. Each save is bound to its original projectId. */
export function flushCloudInBackground() {
  const runs = [...pending.entries()];
  pending.clear();
  for (const [key, run] of runs) {
    window.clearTimeout(timers.get(key));
    timers.delete(key);
    void run().catch(fail);
  }
}

function fail(error: unknown) {
  cloudError = error instanceof Error ? error.message : "The job could not be saved.";
  cloudListeners.forEach((listener) => listener());
}

function client() {
  return createClient();
}

export function startCloudSync() {
  if (started || typeof window === "undefined") return;
  started = true;
  subscribePriceBook(() => {
    if (!applying && !isPriceHidden()) schedule("book", savePriceBook);
  });
  subscribeClients(() => {
    if (!applying) schedule("clients", saveClients);
  });
  subscribeCosting(() => {
    if (!applying && savesLive && projectId) {
      const targetId = projectId;
      const snapshot = getCosting();
      schedule(`costing:${targetId}`, () => saveCostingFor(targetId, snapshot));
    }
  });
  subscribeBooth(() => {
    if (!applying && savesLive && projectId) {
      const targetId = projectId;
      const snapshot = getBooth();
      schedule(`design:${targetId}`, () => saveDesignFor(targetId, snapshot), 1200);
    }
  });
  subscribeJob(() => {
    if (!applying && projectId) {
      const targetId = projectId;
      const snapshot = getJob();
      schedule(`job:${targetId}`, () => saveJobMetaFor(targetId, snapshot), 400);
    }
  });
  onAssetSaved((asset) => void uploadImage(asset));
  onMeshSaved((mesh) => void uploadMesh(mesh));
}

let shopPromise: Promise<void> | null = null;

/** Prices and clients, for the studio and settings pages. Deduplicates concurrent loads. */
export async function loadShop() {
  if (!shopPromise) {
    const supabase = client();
    shopPromise = Promise.all([pullPriceBook(supabase), pullClients(supabase)])
      .then(() => undefined)
      .finally(() => {
        shopPromise = null;
      });
  }
  return shopPromise;
}

let opening: Promise<SavedJob[]> | null = null;

/** Load the lightweight sidebar chat list once. Shop prices/clients refresh in parallel without blocking. */
export function openStudio() {
  if (!opening) {
    opening = loadStudio().finally(() => {
      opening = null;
    });
  }
  return opening;
}

type ListChatRpcRow = {
  chat_id: string;
  project_id: string;
  title: string;
  mode: ChatMode;
  client_id: string | null;
  client_name: string;
  source_kind: SourceKind;
  margin_percent: number;
  simulation_path: string | null;
  run_started_at: string | null;
  updated_at: string | null;
  has_price: boolean;
  has_parts: boolean;
  has_walls: boolean;
  assembled: boolean;
  part_count: number;
};

/**
 * Safely remove untouched legacy blank "New chat" rows (zero messages, zero parts/bays/costing,
 * no client, no simulation, no attachments/quotations/corrections). Costs 0 queries once cleaned.
 */
async function pruneBlankNewChats(supabase: ReturnType<typeof client>, list: SavedJob[]): Promise<SavedJob[]> {
  const candidates = list.filter(
    (job) =>
      job.title === "New chat" &&
      !job.running &&
      !job.clientId &&
      !job.clientName.trim() &&
      !job.simulationPath &&
      !job.hasPrice &&
      !job.hasParts &&
      !job.hasWalls,
  );
  if (candidates.length === 0) return list;
  const projectIds = candidates.map((job) => job.projectId);
  const chatIds = candidates.map((job) => job.chatId);
  const hidePrices = isPriceHidden();
  const [chatsRes, projectsRes, attachmentsRes, quotesRes, correctionsRes] = await Promise.all([
    supabase.from("studio_chats").select("id, messages").in("id", chatIds),
    supabase.from("studio_projects").select("id, costing").in("id", projectIds),
    supabase.from("studio_attachments").select("project_id").in("project_id", projectIds),
    hidePrices
      ? Promise.resolve({ data: [] as Array<{ project_id: string }>, error: null })
      : supabase.from("studio_quotations").select("project_id").in("project_id", projectIds),
    supabase.from("studio_corrections").select("project_id").in("project_id", projectIds),
  ]);
  if (chatsRes.error || projectsRes.error || attachmentsRes.error || quotesRes.error || correctionsRes.error) {
    return list;
  }
  const hasMessages = new Set<string>();
  for (const row of chatsRes.data ?? []) {
    if (Array.isArray(row.messages) && row.messages.length > 0) hasMessages.add(row.id as string);
  }
  const hasOverrides = new Set<string>();
  for (const row of projectsRes.data ?? []) {
    const costing = readCosting(row.costing);
    if (costing.extras.length > 0 || Object.keys(costing.overrides).length > 0) hasOverrides.add(row.id as string);
  }
  const linked = new Set<string>();
  for (const row of attachmentsRes.data ?? []) linked.add(row.project_id as string);
  for (const row of quotesRes.data ?? []) linked.add(row.project_id as string);
  for (const row of correctionsRes.data ?? []) linked.add(row.project_id as string);

  const removable = candidates.filter(
    (job) => !hasMessages.has(job.chatId) && !hasOverrides.has(job.projectId) && !linked.has(job.projectId),
  );
  if (removable.length === 0) return list;
  const removableIds = new Set(removable.map((job) => job.chatId));
  // Delete verified untouched blank rows in the background via RLS-protected deleteJob.
  void Promise.all(removable.map((job) => deleteJob(job.projectId).catch(() => undefined)));
  return list.filter((job) => !removableIds.has(job.chatId));
}

export async function loadStudio(): Promise<SavedJob[]> {
  cloudError = null;
  const supabase = client();
  // Refresh shop price book and clients in parallel without blocking the chat list (localStorage already provides cached values).
  void loadShop().catch(() => undefined);

  const hidePrices = isPriceHidden();
  const rpc = await supabase.rpc("studio_list_chats", { p_mask_prices: hidePrices });
  if (!rpc.error && Array.isArray(rpc.data)) {
    const list: SavedJob[] = (rpc.data as ListChatRpcRow[]).map((row) => ({
      projectId: row.project_id,
      chatId: row.chat_id,
      title: row.title || "New chat",
      mode: row.mode,
      sourceKind: row.source_kind,
      clientId: row.client_id,
      clientName: row.client_name ?? "",
      margin: hidePrices ? 20 : clampClientMargin(row.margin_percent),
      document: createEmptyDesign(),
      costing: readCosting(null),
      messages: [],
      simulationPath: row.simulation_path,
      updatedAt: row.updated_at || "",
      running: isRunning(row.run_started_at),
      hasPrice: Boolean(row.has_price),
      hasParts: Boolean(row.has_parts),
      hasWalls: Boolean(row.has_walls),
      assembled: Boolean(row.assembled),
      partCount: Number(row.part_count) || 0,
      loadedWork: false,
      loadedMessages: false,
    }));
    return pruneBlankNewChats(supabase, list);
  }

  // Fallback for an unmigrated database that does not yet have studio_list_chats().
  const { data, error } = await supabase
    .from("studio_chats")
    .select("id, title, mode, run_started_at, updated_at, studio_projects(id, title, client_id, client_name, source_kind, margin_percent, document, costing, simulation_path, updated_at)")
    .order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return pruneBlankNewChats(
    supabase,
    (data ?? []).flatMap((row) => readJob(row as unknown as ChatRow)),
  );
}

export type SavedManualStand = {
  projectId: string;
  title: string;
  clientId: string | null;
  clientName: string;
  marginPercent: number;
  updatedAt: string;
  manual: ManualQuoteConfig;
  /** Sell total in cents (null when prices are hidden by access permissions). */
  totalCents: number | null;
};

export type LoadedManualQuote = {
  projectId: string;
  title: string;
  clientId: string | null;
  clientName: string;
  marginPercent: number;
  updatedAt: string;
  document: DesignDocument;
  costing: Costing;
};

type ManualProjectRow = {
  id: string;
  title: string | null;
  client_id: string | null;
  client_name: string | null;
  updated_at: string | null;
  margin_percent: number | null;
  costing: unknown;
};

/** Load all saved Manual Quotes directly from studio_projects (independent of studio_chats). */
export async function loadManualStands(): Promise<SavedManualStand[]> {
  const supabase = client();
  const hidePrices = isPriceHidden();
  const { data, error } = await supabase
    .from("studio_projects")
    .select("id, title, client_id, client_name, updated_at, margin_percent, costing")
    .not("costing->manual", "is", null)
    .order("updated_at", { ascending: false })
    .limit(200);

  if (error || !Array.isArray(data)) return [];

  const results: SavedManualStand[] = [];
  for (const raw of data as unknown as ManualProjectRow[]) {
    const costing = readCosting(raw.costing);
    const manual = readManualConfig(costing.manual);
    if (!manual) continue;
    const primaryName = manual.items[0]?.name?.trim() || "Custom Stand";
    const storedTitle = raw.title?.trim() || "";
    const resolvedTitle =
      storedTitle && storedTitle.toLowerCase() !== "custom stand" && storedTitle.toLowerCase() !== "new chat"
        ? storedTitle
        : primaryName;
    const marginPercent = hidePrices ? 20 : clampClientMargin(raw.margin_percent);

    let totalCents: number | null = null;
    if (!hidePrices) {
      const costed = applyCosting([], costing);
      if (costing.sections.length > 0) {
        totalCents = quoteTotals(withMargin(costing.sections, costed.lines, marginPercent), 0).sellCents;
      } else {
        totalCents = sellCents(costed.subtotalCents, marginPercent);
      }
    }

    results.push({
      projectId: raw.id,
      title: resolvedTitle,
      clientId: raw.client_id ?? null,
      clientName: raw.client_name?.trim() || "",
      marginPercent,
      updatedAt: raw.updated_at || "",
      manual,
      totalCents,
    });
  }
  return results;
}

/** Load a single standalone Manual Quote from studio_projects without touching Studio chat/dashboard state. */
export async function loadManualQuoteProject(projectId: string): Promise<LoadedManualQuote | null> {
  const supabase = client();
  const hidePrices = isPriceHidden();
  const { data, error } = await supabase
    .from("studio_projects")
    .select("id, title, client_id, client_name, margin_percent, updated_at, document, costing")
    .eq("id", projectId)
    .maybeSingle();
  if (error || !data) return null;
  const opened = openDesignDocument(data.document);
  const rawDoc = opened.status === "ready" ? opened.document : createEmptyDesign();
  const rawCosting = readCosting(data.costing);
  return {
    projectId: data.id as string,
    title: typeof data.title === "string" ? data.title : "",
    clientId: (data.client_id as string | null) ?? null,
    clientName: typeof data.client_name === "string" ? data.client_name : "",
    marginPercent: hidePrices ? 20 : clampClientMargin(data.margin_percent),
    updatedAt: typeof data.updated_at === "string" ? data.updated_at : "",
    document: hidePrices ? stripDocumentPrices(rawDoc) : rawDoc,
    costing: hidePrices ? stripCostingPrices(rawCosting) : rawCosting,
  };
}

/** Save a standalone Manual Quote directly to studio_projects (never creates a studio_chats row). */
export async function saveManualQuoteProject(input: {
  projectId: string | null;
  title: string;
  client: { id: string | null; name: string };
  marginPercent: number;
  document: DesignDocument;
  costing: Costing;
}): Promise<{ projectId: string; updatedAt: string }> {
  const supabase = client();
  const hidePrices = isPriceHidden();
  const cleanTitle = input.title.trim() || "Custom Stand";
  const payload: Record<string, unknown> = {
    title: cleanTitle,
    client_id: uuidOrNull(input.client.id),
    client_name: input.client.name,
    source_kind: "description",
    document: input.document,
    costing: input.costing,
    updated_at: new Date().toISOString(),
  };
  if (!hidePrices) {
    payload.margin_percent = input.marginPercent;
  }

  if (input.projectId) {
    const { data, error } = await supabase
      .from("studio_projects")
      .update(payload)
      .eq("id", input.projectId)
      .select("id, updated_at")
      .single();
    if (error || !data) throw new Error(error?.message ?? "The quote could not be saved.");
    return { projectId: data.id as string, updatedAt: (data.updated_at as string) || new Date().toISOString() };
  }

  const { data, error } = await supabase
    .from("studio_projects")
    .insert({ ...payload, margin_percent: hidePrices ? 20 : input.marginPercent })
    .select("id, updated_at")
    .single();
  if (error || !data) throw new Error(error?.message ?? "The quote could not be created.");
  return { projectId: data.id as string, updatedAt: (data.updated_at as string) || new Date().toISOString() };
}

/** Delete a standalone Manual Quote and its stored files without touching Studio chat state. */
export async function deleteManualQuoteProject(projectId: string): Promise<void> {
  await deleteJob(projectId);
}

export async function createJob(input: {
  title: string;
  mode: ChatMode;
  document?: DesignDocument;
  costing?: Costing;
  client?: { id: string | null; name: string };
  margin?: number;
  sourceKind?: SourceKind;
}): Promise<SavedJob> {
  const supabase = client();
  const current = getJob();
  const meta = {
    client: input.client ?? current.client,
    margin: input.margin ?? current.margin,
    sourceKind: input.sourceKind ?? current.sourceKind,
  };
  const document = input.document ?? createEmptyDesign();
  const costing = input.costing ?? readCosting(null);
  const { data: project, error } = await supabase
    .from("studio_projects")
    .insert({
      title: input.title,
      client_id: uuidOrNull(meta.client.id),
      client_name: meta.client.name,
      source_kind: meta.sourceKind,
      margin_percent: meta.margin,
      document,
      costing,
    })
    .select("id")
    .single();
  if (error || !project) throw new Error(error?.message ?? "The job could not be created.");
  const { data: chat, error: chatError } = await supabase
    .from("studio_chats")
    .insert({ project_id: project.id, mode: input.mode, title: input.title, messages: [] })
    .select("id")
    .single();
  if (chatError || !chat) throw new Error(chatError?.message ?? "The chat could not be created.");
  const hasParts = document.parts.length > 0;
  const hasWalls = document.walls.some((wall) => wall.bays.length > 0);
  return {
    projectId: project.id,
    chatId: chat.id,
    title: input.title,
    mode: input.mode,
    sourceKind: meta.sourceKind,
    clientId: uuidOrNull(meta.client.id),
    clientName: meta.client.name,
    margin: meta.margin,
    document,
    costing,
    messages: [],
    simulationPath: null,
    updatedAt: new Date().toISOString(),
    running: false,
    hasPrice: costing.extras.length > 0 || hasParts || hasWalls,
    hasParts,
    hasWalls,
    assembled: Boolean(document.assembled),
    partCount: document.parts.length,
    loadedWork: true,
    loadedMessages: true,
  };
}

/** Reset the workspace to an unsaved local draft New Chat. Zero DB writes, instant UI. */
export function enterDraftJob(initial?: { client?: { id: string | null; name: string }; margin?: number; sourceKind?: SourceKind }) {
  flushCloudInBackground();
  projectId = null;
  chatId = null;
  savesLive = false;
  clearSimulation();
  apply(() => {
    replaceBooth(createEmptyDesign());
    setCosting(readCosting(null));
    setJob({
      client: initial?.client ?? { id: null, name: "" },
      margin: initial?.margin ?? 20,
      sourceKind: initial?.sourceKind ?? "description",
    });
  });
  setJobLoadState({ workLoading: false, simulationLoading: false, meshesLoading: false });
}

/**
 * Switch active pointers & metadata immediately when opening a chat, before its heavy
 * project work (document, costing, simulation) finishes loading. Disables saves until work loads.
 */
export function showJobHeader(job: SavedJob) {
  setActiveJob(job);
  if (job.loadedWork) {
    showJob(job);
    return;
  }
  savesLive = false;
  clearSimulation();
  apply(() => {
    replaceBooth(createEmptyDesign());
    setCosting(readCosting(null));
    setJob({
      client: { id: job.clientId, name: job.clientName },
      margin: job.margin,
      sourceKind: job.sourceKind,
    });
  });
  setJobLoadState({ workLoading: true, simulationLoading: false, meshesLoading: false });
}

export function showJob(job: SavedJob) {
  setActiveJob(job);
  designStamps.set(job.projectId, designKey(job.document));
  apply(() => {
    replaceBooth(job.document);
    setCosting(job.costing);
    setJob({
      client: { id: job.clientId, name: job.clientName },
      margin: job.margin,
      sourceKind: job.sourceKind,
    });
  });
  savesLive = true;
  setJobLoadState({ workLoading: false, meshesLoading: false });
  if (!job.simulationPath) {
    clearSimulation();
    setJobLoadState({ simulationLoading: false });
  } else {
    const cached = getCachedSignedUrl(`sb://studio-simulations/${job.simulationPath}`);
    if (cached) {
      setSimulation(cached);
      setJobLoadState({ simulationLoading: false });
    } else {
      clearSimulation();
    }
  }
}

export async function deleteJob(id: string) {
  const supabase = client();
  const hidePrices = isPriceHidden();
  // Every simulation is kept under the project's folder, not only the latest one on the project row.
  const [attachments, quotes, project, simulations] = await Promise.all([
    supabase.from("studio_attachments").select("bucket, path").eq("project_id", id),
    hidePrices
      ? Promise.resolve({ data: [] as Array<{ id: string; pdf_path: string | null }>, error: null })
      : supabase.from("studio_quotations").select("id, pdf_path").eq("project_id", id),
    supabase.from("studio_projects").select("simulation_path").eq("id", id).maybeSingle(),
    supabase.storage.from("studio-simulations").list(id, { limit: 1000 }),
  ]);
  const failed = attachments.error ?? quotes.error ?? project.error ?? simulations.error;
  if (failed) throw new Error(failed.message);
  const bucketFiles = new Map<string, Set<string>>();
  const add = (bucket: string, path: string | null) => {
    if (!path) return;
    const list = bucketFiles.get(bucket) ?? new Set<string>();
    list.add(path);
    bucketFiles.set(bucket, list);
  };
  for (const row of attachments.data ?? []) add(row.bucket as string, row.path as string);
  if (project.data?.simulation_path) add("studio-simulations", project.data.simulation_path as string);
  for (const file of simulations.data ?? []) add("studio-simulations", `${id}/${file.name}`);
  for (const row of quotes.data ?? []) add("studio-quotations", row.pdf_path as string | null);
  const removedFiles = await Promise.all([...bucketFiles.entries()].map(([bucket, paths]) => supabase.storage.from(bucket).remove([...paths])));
  const fileError = removedFiles.find((result) => result.error)?.error;
  if (fileError) throw new Error(fileError.message);

  const quoteIds = (quotes.data ?? []).map((row) => row.id as string);
  if (quoteIds.length > 0) {
    await supabase.from("studio_corrections").delete().in("quotation_id", quoteIds);
    const removed = await supabase.from("studio_quotations").delete().in("id", quoteIds);
    if (removed.error) throw new Error(removed.error.message);
  }
  await supabase.from("studio_corrections").delete().eq("project_id", id);
  const { error } = await supabase.from("studio_projects").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

/** The chat's name and mode. Messages are stored by the server after each reply, never from the browser. */
export async function saveChatMeta(id: string, meta: { title?: string; mode?: ChatMode }) {
  const patch: { title?: string; mode?: ChatMode } = {};
  if (meta.title !== undefined) patch.title = meta.title;
  if (meta.mode !== undefined) patch.mode = meta.mode;
  if (Object.keys(patch).length === 0) return;
  const { error } = await client().from("studio_chats").update(patch).eq("id", id);
  if (error) fail(error);
}

export function scheduleChatMeta(id: string, meta: { title?: string; mode?: ChatMode }) {
  schedule(`chat:${id}`, () => saveChatMeta(id, meta), 400);
}

/** One chat as stored (slim UI payload without providerMetadata/legacy document snapshots). Null when unreadable. */
export async function loadChatState(id: string): Promise<{ messages: UIMessage[]; running: boolean } | null> {
  const supabase = client();
  const rpc = await supabase.rpc("studio_load_chat", { p_chat_id: id, p_mask_prices: isPriceHidden() });
  if (!rpc.error && Array.isArray(rpc.data)) {
    const row = rpc.data[0] as { messages?: unknown; run_started_at?: string | null } | undefined;
    if (!row) return null;
    return {
      messages: Array.isArray(row.messages) ? (row.messages as UIMessage[]) : [],
      running: isRunning(row.run_started_at ?? null),
    };
  }
  const { data, error } = await supabase.from("studio_chats").select("messages, run_started_at").eq("id", id).maybeSingle();
  if (error || !data) return null;
  return {
    messages: Array.isArray(data.messages) ? (data.messages as UIMessage[]) : [],
    running: isRunning(data.run_started_at as string | null),
  };
}

export type LoadedProjectWork = {
  document: DesignDocument;
  costing: Costing;
  simulationPath: string | null;
  clientId: string | null;
  clientName: string;
  sourceKind: SourceKind;
  margin: number;
};

/** Fetch a single project's heavy workspace payload (document, costing, simulation_path) asynchronously. */
export async function loadProjectWork(targetProjectId: string): Promise<LoadedProjectWork | null> {
  const supabase = client();
  const hidePrices = isPriceHidden();
  const rpc = await supabase.rpc("studio_load_project_work", {
    p_project_id: targetProjectId,
    p_mask_prices: hidePrices,
  });
  if (!rpc.error && Array.isArray(rpc.data) && rpc.data[0]) {
    const row = rpc.data[0] as {
      document: unknown;
      costing: unknown;
      simulation_path: string | null;
      client_id: string | null;
      client_name: string | null;
      source_kind: SourceKind | null;
      margin_percent: number | null;
    };
    const opened = openDesignDocument(row.document);
    const doc = opened.status === "ready" ? opened.document : createEmptyDesign();
    const costing = readCosting(row.costing);
    return {
      document: hidePrices ? stripDocumentPrices(doc) : doc,
      costing: hidePrices ? stripCostingPrices(costing) : costing,
      simulationPath: typeof row.simulation_path === "string" && row.simulation_path ? row.simulation_path : null,
      clientId: row.client_id ?? null,
      clientName: row.client_name ?? "",
      sourceKind: row.source_kind ?? "description",
      margin: hidePrices ? 20 : clampClientMargin(row.margin_percent),
    };
  }
  const { data, error } = await supabase
    .from("studio_projects")
    .select("document, costing, simulation_path, client_id, client_name, source_kind, margin_percent")
    .eq("id", targetProjectId)
    .maybeSingle();
  if (error || !data) return null;
  const opened = openDesignDocument(data.document);
  const doc = opened.status === "ready" ? opened.document : createEmptyDesign();
  const costing = readCosting(data.costing);
  return {
    document: hidePrices ? stripDocumentPrices(doc) : doc,
    costing: hidePrices ? stripCostingPrices(costing) : costing,
    simulationPath: typeof data.simulation_path === "string" && data.simulation_path ? data.simulation_path : null,
    clientId: (data.client_id as string | null) ?? null,
    clientName: (data.client_name as string | null) ?? "",
    sourceKind: (data.source_kind as SourceKind) ?? "description",
    margin: hidePrices ? 20 : clampClientMargin(data.margin_percent),
  };
}

/** Show the drawing and costs a reply running on the server has stored so far. Nothing is saved back. */
export async function reloadJobWork() {
  if (!projectId) return;
  const id = projectId;
  const loaded = await loadProjectWork(id);
  if (!loaded || projectId !== id) return;
  designStamps.set(id, designKey(loaded.document));
  apply(() => {
    replaceBooth(loaded.document);
    setCosting(loaded.costing);
  });
  savesLive = true;
  setJobLoadState({ workLoading: false });
  if (loaded.simulationPath) void ensureSimulationLoaded(loaded.simulationPath);
}

/** Ask the server to end the reply on this chat. */
export async function stopChatRun(id: string) {
  await fetch("/api/chat/stop", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chatId: id }) }).catch(() => undefined);
}

/** Where this session's attachments were uploaded, by file name, so the server can store links instead of the files. */
export function attachmentPaths() {
  return Object.fromEntries(files);
}

const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();
const signedUrlInFlight = new Map<string, Promise<string | null>>();

function getCachedSignedUrl(key: string): string | null {
  const cached = signedUrlCache.get(key);
  return cached && cached.expiresAt > Date.now() + 60_000 ? cached.url : null;
}

/** Resolves an sb:// studio storage link (or returns a direct data:/blob:/https: URL) for client-side previewing. */
export async function resolveAttachmentUrl(url: string): Promise<string | null> {
  if (!url) return null;
  if (/^(data:|blob:|https?:)/i.test(url)) return url;
  const link = readStoredFileLink(url);
  if (!link) return null;
  const cached = getCachedSignedUrl(url);
  if (cached) return cached;
  const inFlight = signedUrlInFlight.get(url);
  if (inFlight) return inFlight;
  const request = client()
    .storage.from(link.bucket)
    .createSignedUrl(link.path, 60 * 60)
    .then(({ data }) => {
      if (!data?.signedUrl) return null;
      signedUrlCache.set(url, { url: data.signedUrl, expiresAt: Date.now() + 55 * 60_000 });
      return data.signedUrl;
    })
    .catch(() => null)
    .finally(() => {
      signedUrlInFlight.delete(url);
    });
  signedUrlInFlight.set(url, request);
  return request;
}

/** Batch-sign multiple sb:// links in one network request per bucket so chat image thumbnails load together. */
export async function preloadAttachmentUrls(urls: string[]) {
  const byBucket = new Map<string, { url: string; path: string }[]>();
  const seen = new Set<string>();
  for (const url of urls) {
    if (!url || seen.has(url) || !url.startsWith("sb://")) continue;
    seen.add(url);
    if (getCachedSignedUrl(url) || signedUrlInFlight.has(url)) continue;
    const link = readStoredFileLink(url);
    if (!link) continue;
    const list = byBucket.get(link.bucket) ?? [];
    list.push({ url, path: link.path });
    byBucket.set(link.bucket, list);
  }
  if (byBucket.size === 0) return;
  const supabase = client();
  await Promise.all(
    [...byBucket.entries()].map(async ([bucket, entries]) => {
      const batch = supabase.storage
        .from(bucket)
        .createSignedUrls(
          entries.map((entry) => entry.path),
          60 * 60,
        )
        .then(({ data }) => {
          const map = new Map<string, string>();
          for (const item of data ?? []) {
            if (item.path && item.signedUrl) map.set(item.path, item.signedUrl);
          }
          const expiresAt = Date.now() + 55 * 60_000;
          for (const entry of entries) {
            const signed = map.get(entry.path);
            if (signed) signedUrlCache.set(entry.url, { url: signed, expiresAt });
          }
          return map;
        })
        .catch(() => new Map<string, string>());
      for (const entry of entries) {
        const entryPromise = batch
          .then((map) => map.get(entry.path) ?? null)
          .finally(() => {
            signedUrlInFlight.delete(entry.url);
          });
        signedUrlInFlight.set(entry.url, entryPromise);
      }
      await batch;
    }),
  );
}

export async function uploadAttachment(file: File) {
  if (!projectId) throw new Error("Open a job before attaching a file.");
  const path = `${projectId}/${crypto.randomUUID()}-${safeName(file.name)}`;
  const supabase = client();
  const { error } = await supabase.storage.from("studio-attachments").upload(path, file, { contentType: file.type || "application/octet-stream" });
  if (error) throw new Error(error.message);
  await supabase.from("studio_attachments").insert({ project_id: projectId, bucket: "studio-attachments", path, filename: file.name, mime: file.type, bytes: file.size });
  noteFile(file.name, path);
  return path;
}

/** Lazily resolve and load the active job's simulation image without blocking the chat view. */
export async function ensureSimulationLoaded(path: string | null) {
  if (!path) {
    clearSimulation();
    setJobLoadState({ simulationLoading: false });
    return;
  }
  const key = `sb://studio-simulations/${path}`;
  const cached = getCachedSignedUrl(key);
  if (cached) {
    setSimulation(cached);
    setJobLoadState({ simulationLoading: false });
    return;
  }
  const targetProjectId = projectId;
  setJobLoadState({ simulationLoading: true });
  try {
    const signed = await resolveAttachmentUrl(key);
    if (projectId !== targetProjectId) return;
    if (signed) setSimulation(signed);
  } finally {
    if (projectId === targetProjectId) setJobLoadState({ simulationLoading: false });
  }
}

async function pullPriceBook(supabase: ReturnType<typeof client>) {
  const hidePrices = isPriceHidden();
  const rpc = await supabase.rpc("studio_get_price_book", { p_mask_prices: hidePrices });
  if (!rpc.error && rpc.data && typeof rpc.data === "object") {
    const payload = rpc.data as {
      pricesHidden?: boolean;
      materials?: Array<{
        id: string;
        name: string;
        piece: PriceBook["materials"][number]["piece"];
        unit: "board" | "m2";
        price_cents: number;
        board_width_mm: number | null;
        board_height_mm: number | null;
        thickness_mm: number | null;
        waste_percent: number;
      }>;
      items?: Array<{ id: string; name: string; group: PriceBook["items"][number]["group"]; unit: string; price_cents: number }>;
      catalog?: Record<string, number>;
      rules?: unknown;
    };
    const masked = hidePrices || Boolean(payload.pricesHidden);
    const mats = Array.isArray(payload.materials) ? payload.materials : [];
    const items = Array.isArray(payload.items) ? payload.items : [];
    if (!mats.length && !items.length) {
      if (!masked) {
        await writePriceBook(getPriceBook());
      } else {
        apply(() => setPriceBook(stripPriceBookPrices(getPriceBook())));
      }
      return;
    }
    const book = readPriceBook({
      version: 1,
      starter: 2,
      materials: mats.map((row) => ({
        id: row.id,
        name: row.name,
        piece: row.piece,
        unit: row.unit,
        priceCents: masked ? 0 : row.price_cents,
        ...(row.board_width_mm ? { boardWidthMm: Number(row.board_width_mm) } : {}),
        ...(row.board_height_mm ? { boardHeightMm: Number(row.board_height_mm) } : {}),
        ...(row.thickness_mm ? { thicknessMm: Number(row.thickness_mm) } : {}),
        wastePercent: Number(row.waste_percent),
      })),
      items: items.map((row) => ({
        id: row.id,
        name: row.name,
        group: row.group,
        unit: row.unit,
        priceCents: masked ? 0 : row.price_cents,
      })),
      catalog: masked ? {} : payload.catalog && typeof payload.catalog === "object" ? payload.catalog : {},
      rules: payload.rules ?? getPriceBook().rules,
    });
    apply(() => setPriceBook(masked ? stripPriceBookPrices(book) : book));
    return;
  }

  // Fallback for an unmigrated database.
  const [materials, items, catalog, rules] = await Promise.all([
    supabase.from("studio_materials").select("*"),
    supabase.from("studio_price_items").select("*"),
    supabase.from("studio_catalog_prices").select("sku, price_cents"),
    supabase.from("studio_settings").select("value").eq("key", "shop_rules").maybeSingle(),
  ]);
  if (!materials.data?.length && !items.data?.length) {
    if (!hidePrices) await writePriceBook(getPriceBook());
    else apply(() => setPriceBook(stripPriceBookPrices(getPriceBook())));
    return;
  }
  const prices: Record<string, number> = {};
  if (!hidePrices) {
    for (const row of catalog.data ?? []) prices[row.sku] = row.price_cents;
  }
  const book = readPriceBook({
    version: 1,
    starter: 2,
    materials: (materials.data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      piece: row.piece,
      unit: row.unit,
      priceCents: hidePrices ? 0 : row.price_cents,
      ...(row.board_width_mm ? { boardWidthMm: Number(row.board_width_mm) } : {}),
      ...(row.board_height_mm ? { boardHeightMm: Number(row.board_height_mm) } : {}),
      ...(row.thickness_mm ? { thicknessMm: Number(row.thickness_mm) } : {}),
      wastePercent: Number(row.waste_percent),
    })),
    items: (items.data ?? []).map((row) => ({ id: row.id, name: row.name, group: row.group, unit: row.unit, priceCents: hidePrices ? 0 : row.price_cents })),
    catalog: prices,
    rules: rules.data?.value ?? getPriceBook().rules,
  });
  apply(() => setPriceBook(hidePrices ? stripPriceBookPrices(book) : book));
}

async function savePriceBook() {
  if (isPriceHidden()) return;
  await writePriceBook(getPriceBook());
}

async function writePriceBook(book: PriceBook) {
  const supabase = client();
  const materials = book.materials.map((material) => ({
    id: material.id,
    name: material.name,
    piece: material.piece,
    unit: material.unit,
    price_cents: material.priceCents,
    board_width_mm: material.boardWidthMm ?? null,
    board_height_mm: material.boardHeightMm ?? null,
    thickness_mm: material.thicknessMm ?? null,
    waste_percent: material.wastePercent,
    updated_at: new Date().toISOString(),
  }));
  const items = book.items.map((item: PriceItem) => ({
    id: item.id,
    name: item.name,
    group: item.group,
    unit: item.unit,
    price_cents: item.priceCents,
    updated_at: new Date().toISOString(),
  }));
  const catalog = Object.entries(book.catalog).map(([sku, price_cents]) => ({ sku, price_cents }));
  const saved = await Promise.all([
    materials.length ? supabase.from("studio_materials").upsert(materials) : Promise.resolve({ error: null }),
    items.length ? supabase.from("studio_price_items").upsert(items) : Promise.resolve({ error: null }),
    catalog.length ? supabase.from("studio_catalog_prices").upsert(catalog) : Promise.resolve({ error: null }),
  ]);
  const problem = saved.find((result) => result.error);
  if (problem?.error) return fail(problem.error);
  // Not checked: an older database has no settings table yet, and the prices above must still save.
  await supabase.from("studio_settings").upsert({ key: "shop_rules", value: book.rules, updated_at: new Date().toISOString() });
  await dropMissing(supabase, "studio_materials", "id", materials.map((row) => row.id));
  await dropMissing(supabase, "studio_price_items", "id", items.map((row) => row.id));
  await dropMissing(supabase, "studio_catalog_prices", "sku", catalog.map((row) => row.sku));
}

async function pullClients(supabase: ReturnType<typeof client>) {
  const [clients, contacts, locations] = await Promise.all([
    supabase.from("studio_clients").select("*").order("created_at"),
    supabase.from("studio_client_contacts").select("*"),
    supabase.from("studio_client_locations").select("*"),
  ]);
  if (!clients.data?.length) {
    if (getClients().length > 0) await writeClients(getClients());
    return;
  }
  apply(() =>
    replaceClients(
      clients.data.map((row) => ({
        id: row.id,
        name: row.name,
        marginPercent: clampClientMargin(row.margin_percent),
        createdAt: Date.parse(row.created_at) || 0,
        contacts: (contacts.data ?? [])
          .filter((item) => item.client_id === row.id)
          .map((item) => ({ id: item.id, name: item.name, role: item.role, phone: item.phone, email: item.email })),
        locations: (locations.data ?? [])
          .filter((item) => item.client_id === row.id)
          .map((item) => ({
            id: item.id,
            place: item.place,
            spot: item.spot,
            widthMm: item.width_mm,
            heightMm: item.height_mm,
            depthMm: item.depth_mm,
            notes: typeof item.notes === "string" ? item.notes : "",
          })),
      })),
    ),
  );
}

let clientsWriteChain: Promise<void> = Promise.resolve();

async function saveClients() {
  clientsWriteChain = clientsWriteChain.then(() => writeClients(getClients())).catch(fail);
  return clientsWriteChain;
}

/** Flush any pending client/location changes immediately so photo uploads have valid foreign keys. */
export async function ensureClientsSynced() {
  cancelScheduled("clients");
  await saveClients();
}

async function writeClients(list: Client[]) {
  const supabase = client();
  let idsUpgraded = false;
  const next: Client[] = list.map((item) => {
    const id = UUID.test(item.id) ? item.id : crypto.randomUUID();
    if (id !== item.id) idsUpgraded = true;
    const contacts = item.contacts.map((contact) => {
      const cid = UUID.test(contact.id) ? contact.id : crypto.randomUUID();
      if (cid !== contact.id) idsUpgraded = true;
      return cid === contact.id ? contact : { ...contact, id: cid };
    });
    const locations = item.locations.map((location) => {
      const lid = UUID.test(location.id) ? location.id : crypto.randomUUID();
      if (lid !== location.id) idsUpgraded = true;
      return lid === location.id ? location : { ...location, id: lid };
    });
    return {
      ...item,
      id,
      marginPercent: clampClientMargin(item.marginPercent),
      contacts,
      locations,
    };
  });
  if (idsUpgraded) apply(() => replaceClients(next));

  if (next.length > 0) {
    const hidePrices = isPriceHidden();
    const { error } = await supabase.from("studio_clients").upsert(
      next.map((item) => ({
        id: item.id,
        name: item.name,
        ...(hidePrices ? {} : { margin_percent: item.marginPercent }),
        created_at: new Date(item.createdAt || Date.now()).toISOString(),
      })),
    );
    if (error) return fail(error);
  }

  for (const item of next) {
    const contactRows = item.contacts.map((contact) => ({
      id: contact.id,
      client_id: item.id,
      name: contact.name,
      role: contact.role,
      phone: contact.phone,
      email: contact.email,
    }));
    if (contactRows.length > 0) {
      const { error } = await supabase.from("studio_client_contacts").upsert(contactRows);
      if (error) return fail(error);
      const { error: delErr } = await supabase
        .from("studio_client_contacts")
        .delete()
        .eq("client_id", item.id)
        .not("id", "in", `(${contactRows.map((row) => `"${row.id}"`).join(",")})`);
      if (delErr) return fail(delErr);
    } else {
      const { error: delErr } = await supabase.from("studio_client_contacts").delete().eq("client_id", item.id);
      if (delErr) return fail(delErr);
    }

    const locationRows = item.locations.map((location) => ({
      id: location.id,
      client_id: item.id,
      place: location.place,
      spot: location.spot,
      width_mm: location.widthMm,
      height_mm: location.heightMm,
      depth_mm: location.depthMm,
      notes: location.notes,
    }));
    if (locationRows.length > 0) {
      const { error } = await supabase.from("studio_client_locations").upsert(locationRows);
      if (error) return fail(error);
      const { error: delErr } = await supabase
        .from("studio_client_locations")
        .delete()
        .eq("client_id", item.id)
        .not("id", "in", `(${locationRows.map((row) => `"${row.id}"`).join(",")})`);
      if (delErr) return fail(delErr);
    } else {
      const { error: delErr } = await supabase.from("studio_client_locations").delete().eq("client_id", item.id);
      if (delErr) return fail(delErr);
    }
  }

  // Clean up any removed clients along with their stored location photos.
  const keepIds = new Set(next.map((item) => item.id));
  const { data: existingClients, error: listErr } = await supabase.from("studio_clients").select("id");
  if (listErr) return fail(listErr);
  const removedClientIds = (existingClients ?? [])
    .map((row) => String(row.id))
    .filter((id) => !keepIds.has(id));
  if (removedClientIds.length > 0) {
    const { data: orphanPhotos } = await supabase
      .from("studio_client_photos")
      .select("bucket, path")
      .in("client_id", removedClientIds);
    const byBucket = new Map<string, string[]>();
    for (const photo of orphanPhotos ?? []) {
      const bucket = String(photo.bucket || "studio-client-photos");
      const path = String(photo.path || "");
      if (!path) continue;
      const bucketPaths = byBucket.get(bucket) ?? [];
      bucketPaths.push(path);
      byBucket.set(bucket, bucketPaths);
    }
    if (byBucket.size > 0) {
      await Promise.all([...byBucket.entries()].map(([bucket, paths]) => supabase.storage.from(bucket).remove(paths)));
    }
    const { error: dropErr } = await supabase.from("studio_clients").delete().in("id", removedClientIds);
    if (dropErr) fail(dropErr);
  }
}

async function saveCostingFor(targetProjectId: string, costing: Costing) {
  const hidePrices = isPriceHidden();
  if (hidePrices) {
    const { error } = await client().rpc("studio_save_project_work", {
      p_project_id: targetProjectId,
      p_document: null,
      p_costing: costing,
      p_mask_prices: true,
    });
    if (error) fail(error);
    return;
  }
  const { error } = await client().from("studio_projects").update({ costing, updated_at: new Date().toISOString() }).eq("id", targetProjectId);
  if (error) fail(error);
}

async function saveDesignFor(targetProjectId: string, document: DesignDocument) {
  const key = designKey(document);
  const supabase = client();
  if (isPriceHidden()) {
    const { error } = await supabase.rpc("studio_save_project_work", {
      p_project_id: targetProjectId,
      p_document: document,
      p_costing: null,
      p_mask_prices: true,
    });
    if (error) return fail(error);
  } else {
    const { error } = await supabase.from("studio_projects").update({ document, updated_at: new Date().toISOString() }).eq("id", targetProjectId);
    if (error) return fail(error);
  }
  if (key === designStamps.get(targetProjectId)) return;
  designStamps.set(targetProjectId, key);
  await supabase.from("studio_design_versions").insert({ project_id: targetProjectId, document, design_key: key, author: "user" });
}

async function saveJobMetaFor(targetProjectId: string, meta: ReturnType<typeof getJob>) {
  const hidePrices = isPriceHidden();
  const { error } = await client()
    .from("studio_projects")
    .update({
      client_id: uuidOrNull(meta.client.id),
      client_name: meta.client.name,
      source_kind: meta.sourceKind,
      ...(hidePrices ? {} : { margin_percent: meta.margin }),
      updated_at: new Date().toISOString(),
    })
    .eq("id", targetProjectId);
  if (error) fail(error);
}

async function dropMissing(supabase: ReturnType<typeof client>, table: "studio_materials" | "studio_price_items" | "studio_catalog_prices" | "studio_clients", column: "id" | "sku", keep: string[]) {
  if (keep.length === 0) {
    const { error } = await supabase.from(table).delete().neq(column, "");
    if (error) fail(error);
    return;
  }
  const { error } = await supabase.from(table).delete().not(column, "in", `(${keep.map((id) => `"${id}"`).join(",")})`);
  if (error) fail(error);
}

function uuidOrNull(id: string | null) {
  return id && UUID.test(id) ? id : null;
}

function safeName(name: string) {
  return name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 80) || "file";
}

type ChatRow = {
  id: string;
  title: string;
  mode: ChatMode;
  messages?: unknown;
  run_started_at: string | null;
  updated_at?: string | null;
  studio_projects: {
    id: string;
    title: string;
    client_id: string | null;
    client_name: string;
    source_kind: SourceKind;
    margin_percent: number;
    document: unknown;
    costing: unknown;
    simulation_path: string | null;
    updated_at?: string | null;
  } | Array<{
    id: string;
    title: string;
    client_id: string | null;
    client_name: string;
    source_kind: SourceKind;
    margin_percent: number;
    document: unknown;
    costing: unknown;
    simulation_path: string | null;
    updated_at?: string | null;
  }> | null;
};

function readJob(row: ChatRow): SavedJob[] {
  const project = Array.isArray(row.studio_projects) ? row.studio_projects[0] : row.studio_projects;
  if (!project) return [];
  const opened = openDesignDocument(project.document);
  const document = opened.status === "ready" ? opened.document : createEmptyDesign();
  const costing = readCosting(project.costing);
  const hasParts = document.parts.length > 0;
  const hasWalls = document.walls.some((wall) => wall.bays.length > 0);
  return [
    {
      projectId: project.id,
      chatId: row.id,
      title: row.title || project.title,
      mode: row.mode,
      sourceKind: project.source_kind,
      clientId: project.client_id,
      clientName: project.client_name ?? "",
      margin: clampClientMargin(project.margin_percent),
      document,
      costing,
      messages: Array.isArray(row.messages) ? (row.messages as UIMessage[]) : [],
      simulationPath: project.simulation_path,
      updatedAt: row.updated_at || project.updated_at || "",
      running: isRunning(row.run_started_at),
      hasPrice: costing.extras.length > 0 || hasParts || hasWalls,
      hasParts,
      hasWalls,
      assembled: Boolean(document.assembled),
      partCount: document.parts.length,
      loadedWork: true,
      loadedMessages: Array.isArray(row.messages),
    },
  ];
}

type LibraryRow = {
  id: string;
  kind: string;
  name: string;
  path: string;
  mime: string;
  width: number;
  height: number;
  depth: number;
  bytes: number;
};

function blobToDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function byteCopy(view: ArrayBufferView) {
  return new Uint8Array(view.buffer, view.byteOffset, view.byteLength).slice();
}

async function uploadImage(asset: StudioAsset) {
  const blob = await fetch(asset.dataUrl).then((response) => response.blob());
  const ext = blob.type === "image/jpeg" ? "jpg" : "png";
  const path = `library/images/${asset.id}.${ext}`;
  const supabase = client();
  const { error } = await supabase.storage.from("studio-assets").upload(path, blob, { upsert: true, contentType: blob.type || "image/png" });
  if (error) {
    fail(error);
    return;
  }
  const { error: rowError } = await supabase.from("studio_library").upsert({
    id: asset.id,
    kind: "image",
    name: asset.name,
    path,
    mime: blob.type || "image/png",
    width: asset.width,
    height: asset.height,
    depth: 0,
    bytes: asset.bytes,
  });
  if (rowError) fail(rowError);
}

async function uploadMesh(mesh: StoredMesh) {
  const path = `library/meshes/${mesh.id}.pos`;
  const supabase = client();
  const body = new Blob([byteCopy(mesh.positions)], { type: "application/octet-stream" });
  const { error } = await supabase.storage.from("studio-assets").upload(path, body, { upsert: true, contentType: "application/octet-stream" });
  if (error) {
    fail(error);
    return;
  }
  let indexPath = "";
  if (mesh.indices && mesh.indices.length > 0) {
    indexPath = `library/meshes/${mesh.id}.idx`;
    const indexBody = new Blob([byteCopy(mesh.indices)], { type: "application/octet-stream" });
    const index = await supabase.storage.from("studio-assets").upload(indexPath, indexBody, { upsert: true, contentType: "application/octet-stream" });
    if (index.error) {
      fail(index.error);
      return;
    }
  }
  const { error: rowError } = await supabase.from("studio_library").upsert({
    id: mesh.id,
    kind: "mesh",
    name: mesh.id,
    path,
    mime: indexPath,
    width: mesh.width,
    height: mesh.height,
    depth: mesh.depth,
    bytes: body.size,
  });
  if (rowError) fail(rowError);
}

const meshLoads = new Map<string, Promise<void>>();
const assetLoads = new Map<string, Promise<void>>();

async function downloadMesh(row: LibraryRow) {
  const supabase = client();
  const [positions, index] = await Promise.all([
    supabase.storage.from("studio-assets").download(row.path),
    row.mime ? supabase.storage.from("studio-assets").download(row.mime) : Promise.resolve({ data: null }),
  ]);
  if (!positions.data) return;
  installMeshes([
    {
      id: row.id,
      positions: new Float32Array(await positions.data.arrayBuffer()),
      indices: index.data ? new Uint32Array(await index.data.arrayBuffer()) : null,
      width: Number(row.width),
      height: Number(row.height),
      depth: Number(row.depth),
    },
  ]);
}

/**
 * Lazily fetch ONLY the imported 3D meshes this design draws that are not already in IndexedDB.
 * Queries only those exact ids instead of scanning the full 1,000+ row studio_library table.
 */
export async function loadDesignMeshes(document: DesignDocument) {
  const wanted = [...new Set(document.parts.flatMap((part) => (part.meshId ? [part.meshId] : [])))];
  if (wanted.length === 0) {
    setJobLoadState({ meshesLoading: false });
    return;
  }
  const local = new Set((await localMeshes()).map((mesh) => mesh.id));
  const missing = wanted.filter((id) => !local.has(id));
  if (missing.length === 0) {
    setJobLoadState({ meshesLoading: false });
    return;
  }
  const targetProjectId = projectId;
  setJobLoadState({ meshesLoading: true });
  try {
    const supabase = client();
    const { data, error } = await supabase.from("studio_library").select("*").eq("kind", "mesh").in("id", missing);
    if (error || !data?.length) return;
    const rows = data as LibraryRow[];
    await Promise.all(
      rows.map((row) => {
        if (!meshLoads.has(row.id)) {
          meshLoads.set(
            row.id,
            downloadMesh(row)
              .catch(() => undefined)
              .finally(() => {
                meshLoads.delete(row.id);
              }),
          );
        }
        return meshLoads.get(row.id)!;
      }),
    );
  } finally {
    if (projectId === targetProjectId) setJobLoadState({ meshesLoading: false });
  }
}

/** Lazily fetch ONLY the artwork images referenced by this design that are not already in IndexedDB. */
export async function loadDesignAssets(document: DesignDocument) {
  const wanted = new Set<string>();
  for (const part of document.parts) {
    for (const img of part.images ?? []) wanted.add(img.assetId);
  }
  for (const wall of document.walls) {
    for (const bay of wall.bays) {
      if (bay.graphicAssetId) wanted.add(bay.graphicAssetId);
    }
  }
  if (wanted.size === 0) return;
  const existing = await localAssets();
  const localIds = new Set(existing.map((asset) => asset.id));
  const missing = [...wanted].filter((id) => !localIds.has(id));
  if (missing.length === 0) return;
  const supabase = client();
  const { data, error } = await supabase.from("studio_library").select("*").eq("kind", "image").in("id", missing);
  if (error || !data?.length) return;
  const downloaded = await Promise.all(
    (data as LibraryRow[]).map(async (row): Promise<StudioAsset | null> => {
      if (assetLoads.has(row.id)) {
        await assetLoads.get(row.id);
        return null;
      }
      let result: StudioAsset | null = null;
      const job = (async () => {
        const file = await supabase.storage.from("studio-assets").download(row.path);
        if (!file.data) return;
        result = {
          id: row.id,
          name: row.name,
          dataUrl: await blobToDataUrl(file.data),
          width: Number(row.width),
          height: Number(row.height),
          bytes: row.bytes,
        };
      })()
        .catch(() => undefined)
        .finally(() => {
          assetLoads.delete(row.id);
        });
      assetLoads.set(row.id, job);
      await job;
      return result;
    }),
  );
  const fresh = downloaded.filter((asset): asset is StudioAsset => asset !== null);
  if (fresh.length > 0) {
    const merged = [...existing, ...fresh.filter((asset) => !localIds.has(asset.id))];
    installAssets(merged);
  }
}
