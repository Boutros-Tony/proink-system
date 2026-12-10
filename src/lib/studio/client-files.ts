import { isPriceHidden } from "@/lib/studio/access";
import { getPriceBook } from "@/lib/studio/price-book";
import { createClient } from "@/lib/supabase/client";
import { seedCatalog } from "@/lib/systems/catalog";
import { applyCosting, readCosting, type CostLine } from "@/lib/systems/costing";
import { createEmptyDesign } from "@/lib/systems/modular/patch";
import { produceDesign } from "@/lib/systems/modular/produce";
import { openDesignDocument, type DesignDocument } from "@/lib/systems/modular/schema";
import { clientSections, quoteTotals, type QuoteMeta, type QuoteSection } from "@/lib/systems/sections";

export type ClientFileKind = "quotation" | "attachment" | "simulation" | "location_photo";

export type ClientDraftQuote = {
  projectId: string;
  chatId: string | null;
  title: string;
  clientName: string;
  document: DesignDocument;
  lines: CostLine[];
  sections: QuoteSection[];
  quote: QuoteMeta;
  marginPercent: number;
};

export type ClientFileEntry = {
  id: string;
  kind: ClientFileKind;
  name: string;
  bucket: string;
  path: string | null;
  mime: string;
  bytes: number | null;
  projectTitle: string;
  date: string;
  /** Quotation-specific metadata */
  quoteRef?: string;
  quoteRevision?: number;
  quoteStatus?: string;
  grandTotalCents?: number;
  /** Live priced quotation from studio_projects (previewable inline before PDF download). */
  draftQuote?: ClientDraftQuote;
};

type ChatStub = {
  id: string;
  title: string | null;
};

type ProjectRow = {
  id: string;
  title: string | null;
  client_name: string | null;
  simulation_path: string | null;
  margin_percent: number | string | null;
  document: unknown;
  costing: unknown;
  updated_at: string | null;
  studio_chats: ChatStub | ChatStub[] | null;
};

type AttachmentRow = {
  id: string;
  project_id: string;
  bucket: string | null;
  path: string;
  filename: string | null;
  mime: string | null;
  bytes: number | null;
  created_at: string | null;
};

type QuotationRow = {
  id: string;
  project_id: string | null;
  ref: string | null;
  revision: number | null;
  status: string | null;
  title: string | null;
  grand_total_cents: number | null;
  pdf_path: string | null;
  issued_at: string | null;
};

type ClientPhotoRow = {
  id: string;
  location_id: string | null;
  bucket: string | null;
  path: string;
  filename: string | null;
  mime: string | null;
  bytes: number | null;
  caption: string | null;
  created_at: string | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function escapeIlike(value: string) {
  return value.replace(/[%_\\]/g, "\\$&");
}

function filenameFromPath(path: string) {
  const part = path.split("/").pop() ?? path;
  return part.replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i, "") || part;
}

function projectChat(project: ProjectRow): ChatStub | null {
  if (!project.studio_chats) return null;
  return Array.isArray(project.studio_chats) ? (project.studio_chats[0] ?? null) : project.studio_chats;
}

function meaningfulTitle(value: string | null | undefined) {
  const trimmed = value?.trim() ?? "";
  if (!trimmed || trimmed.toLowerCase() === "new chat") return "";
  return trimmed;
}

function resolveProjectTitle(project: ProjectRow) {
  const chat = projectChat(project);
  return meaningfulTitle(chat?.title) || meaningfulTitle(project.title) || "Stand";
}

function buildDraftQuote(project: ProjectRow, fallbackClientName: string): { draft: ClientDraftQuote; grandTotalCents: number } | null {
  try {
    const opened = openDesignDocument(project.document);
    const doc = opened.status === "ready" ? opened.document : createEmptyDesign();
    const costing = readCosting(project.costing);
    const hasDesign = doc.parts.length > 0 || doc.walls.some((wall) => wall.bays.length > 0);
    if (!hasDesign && costing.extras.length === 0) return null;

    const priceBook = getPriceBook();
    const production = produceDesign(doc, seedCatalog(), priceBook);
    const costed = applyCosting(production.lines, costing);
    const parsedMargin = Number(project.margin_percent);
    const marginPercent = Number.isFinite(parsedMargin) ? Math.min(100, Math.max(0, parsedMargin)) : 20;
    const priced = clientSections(doc, costed.lines, marginPercent, costing.quote, costing.sections);
    const totals = quoteTotals(priced, costing.quote.vatPercent);
    if (priced.length === 0 || totals.grandTotalCents <= 0) return null;

    const chat = projectChat(project);
    const title = costing.quote.title.trim() || resolveProjectTitle(project);
    return {
      draft: {
        projectId: project.id,
        chatId: chat?.id ?? null,
        title,
        clientName: project.client_name?.trim() || fallbackClientName,
        document: doc,
        lines: costed.lines,
        sections: costing.sections,
        quote: costing.quote,
        marginPercent,
      },
      grandTotalCents: totals.grandTotalCents,
    };
  } catch {
    return null;
  }
}

/**
 * Loads all files associated with a client:
 * - Client location photos (`studio_client_photos`)
 * - Chat attachments (`studio_attachments`) across all of the client's projects
 * - Generated stand simulations (`studio_projects.simulation_path`)
 * - Issued quotation PDFs (`studio_quotations`)
 * - Live priced quotations on the client's projects (`studio_projects`) not yet downloaded as PDF
 */
export async function loadClientFiles(client: {
  id: string;
  name: string;
  locations?: Array<{ id: string; place: string; spot: string }>;
}): Promise<ClientFileEntry[]> {
  const supabase = createClient();
  const trimmedName = client.name.trim();
  const hasUuid = UUID_RE.test(client.id);
  const projectSelect = "id, title, client_name, simulation_path, margin_percent, document, costing, updated_at, studio_chats(id, title)";

  // 1. Find every project linked by client_id or client_name, plus uploaded location photos in parallel.
  const projectQueries = [];
  if (hasUuid) {
    projectQueries.push(supabase.from("studio_projects").select(projectSelect).eq("client_id", client.id));
  }
  if (trimmedName) {
    projectQueries.push(
      supabase.from("studio_projects").select(projectSelect).ilike("client_name", escapeIlike(trimmedName)),
    );
  }

  const photosPromise = hasUuid
    ? supabase
        .from("studio_client_photos")
        .select("id, location_id, bucket, path, filename, mime, bytes, caption, created_at")
        .eq("client_id", client.id)
        .order("created_at", { ascending: false })
    : Promise.resolve({ data: [] as ClientPhotoRow[], error: null });

  const [photosRes, ...projectResults] = await Promise.all([photosPromise, ...projectQueries]);
  const projectMap = new Map<string, ProjectRow>();
  for (const res of projectResults) {
    for (const row of (res.data ?? []) as ProjectRow[]) {
      if (!projectMap.has(row.id)) projectMap.set(row.id, row);
    }
  }
  const projectIds = Array.from(projectMap.keys());

  const locationLabelById = new Map<string, string>();
  for (const loc of client.locations ?? []) {
    const label = [loc.place, loc.spot].filter(Boolean).join(" · ");
    if (label) locationLabelById.set(loc.id, label);
  }

  // 2. Fetch chat attachments and issued quotations in parallel.
  const attachmentPromise =
    projectIds.length > 0
      ? supabase
          .from("studio_attachments")
          .select("id, project_id, bucket, path, filename, mime, bytes, created_at")
          .in("project_id", projectIds)
          .order("created_at", { ascending: false })
      : Promise.resolve({ data: [] as AttachmentRow[], error: null });

  const hidePrices = isPriceHidden();
  const quotationPromises: Array<PromiseLike<{ data: QuotationRow[] | null }>> = [];
  for (const pid of projectIds) {
    quotationPromises.push(
      supabase.rpc("studio_list_quotations", {
        p_project_id: pid,
        p_client_name: null,
        p_mask_prices: hidePrices,
      }) as PromiseLike<{ data: QuotationRow[] | null }>,
    );
  }
  if (trimmedName) {
    quotationPromises.push(
      supabase.rpc("studio_list_quotations", {
        p_project_id: null,
        p_client_name: trimmedName,
        p_mask_prices: hidePrices,
      }) as PromiseLike<{ data: QuotationRow[] | null }>,
    );
  }

  const [attachmentRes, ...quotationResults] = await Promise.all([attachmentPromise, ...quotationPromises]);

  const entries: ClientFileEntry[] = [];

  // Client location photos
  for (const row of (photosRes.data ?? []) as ClientPhotoRow[]) {
    const locLabel = row.location_id ? locationLabelById.get(row.location_id) : undefined;
    const detail = [locLabel || "Unassigned location", row.caption?.trim() || ""].filter(Boolean).join(" — ");
    entries.push({
      id: `locphoto:${row.id}`,
      kind: "location_photo",
      name: row.filename?.trim() || filenameFromPath(row.path),
      bucket: row.bucket || "studio-client-photos",
      path: row.path,
      mime: row.mime || "image/jpeg",
      bytes: typeof row.bytes === "number" ? row.bytes : null,
      projectTitle: detail,
      date: row.created_at || "",
    });
  }

  // Chat attachments
  for (const row of (attachmentRes.data ?? []) as AttachmentRow[]) {
    const project = projectMap.get(row.project_id);
    entries.push({
      id: `att:${row.id}`,
      kind: "attachment",
      name: row.filename?.trim() || filenameFromPath(row.path),
      bucket: row.bucket || "studio-attachments",
      path: row.path,
      mime: row.mime || "",
      bytes: typeof row.bytes === "number" ? row.bytes : null,
      projectTitle: project ? resolveProjectTitle(project) : "Chat",
      date: row.created_at || project?.updated_at || "",
    });
  }

  // Generated simulations on projects
  for (const project of projectMap.values()) {
    if (!project.simulation_path) continue;
    const label = resolveProjectTitle(project);
    entries.push({
      id: `sim:${project.id}`,
      kind: "simulation",
      name: `${label} — Simulation.png`,
      bucket: "studio-simulations",
      path: project.simulation_path,
      mime: "image/png",
      bytes: null,
      projectTitle: label,
      date: project.updated_at || "",
    });
  }

  // Issued quotations (deduplicated across project_id + client_name queries)
  const seenQuotes = new Set<string>();
  const issuedProjectIds = new Set<string>();
  for (const res of quotationResults) {
    for (const row of (res.data ?? []) as QuotationRow[]) {
      if (seenQuotes.has(row.id)) continue;
      seenQuotes.add(row.id);
      if (row.project_id) issuedProjectIds.add(row.project_id);
      const ref = row.ref?.trim() || "Quotation";
      const rev = row.revision ?? 1;
      const revSuffix = rev > 1 ? ` rev ${rev}` : "";
      const project = row.project_id ? projectMap.get(row.project_id) : undefined;
      entries.push({
        id: `quote:${row.id}`,
        kind: "quotation",
        name: row.title?.trim() || `${ref}${revSuffix}.pdf`,
        bucket: "studio-quotations",
        path: hidePrices ? null : row.pdf_path || null,
        mime: "application/pdf",
        bytes: null,
        projectTitle: project ? resolveProjectTitle(project) : "",
        date: row.issued_at || "",
        quoteRef: ref,
        quoteRevision: rev,
        quoteStatus: row.status || "draft",
        grandTotalCents: !hidePrices && typeof row.grand_total_cents === "number" ? row.grand_total_cents : undefined,
      });
    }
  }

  // Live priced quotations on the client's projects that haven't been downloaded into studio_quotations yet
  if (!hidePrices) {
    for (const project of projectMap.values()) {
      if (issuedProjectIds.has(project.id)) continue;
      const built = buildDraftQuote(project, trimmedName);
      if (!built) continue;
      entries.push({
        id: `draft-quote:${project.id}`,
        kind: "quotation",
        name: built.draft.title,
        bucket: "studio-quotations",
        path: null,
        mime: "application/pdf",
        bytes: null,
        projectTitle: resolveProjectTitle(project),
        date: project.updated_at || "",
        quoteRef: "Quote",
        quoteStatus: "draft",
        grandTotalCents: built.grandTotalCents,
        draftQuote: built.draft,
      });
    }
  }

  // Sort newest first.
  entries.sort((a, b) => {
    const timeA = a.date ? Date.parse(a.date) : 0;
    const timeB = b.date ? Date.parse(b.date) : 0;
    return (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0);
  });

  return entries;
}

/** Creates a short-lived signed URL for viewing or downloading a stored client file. */
export async function resolveClientFileUrl(bucket: string, path: string, downloadName?: string): Promise<string | null> {
  const supabase = createClient();
  const options = downloadName ? { download: downloadName } : undefined;
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 60 * 60, options);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}
