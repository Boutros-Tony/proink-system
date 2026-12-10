import type { SupabaseClient } from "@supabase/supabase-js";
import { buildQuotationPdf } from "@/lib/production/pdf";
import { quotationFigures } from "@/lib/production/quotation";
import { loadShopPriceBook, type StudioGate } from "@/lib/studio/server-data";
import { readCosting } from "@/lib/systems/costing";
import type { DesignDocument } from "@/lib/systems/modular/schema";
import { sectionCostCents, sectionMark } from "@/lib/systems/sections";

export function clampQuoteMargin(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 20;
  return Math.min(100, Math.max(0, value));
}

async function nextQuoteRef(supabase: SupabaseClient): Promise<string> {
  const { data } = await supabase.from("studio_quotations").select("ref").like("ref", "PI%");
  let highest = 117326;
  for (const row of data ?? []) {
    const value = Number(String(row.ref).replace(/^PI/, ""));
    if (Number.isFinite(value) && value > highest) highest = value;
  }
  return `PI${highest + 1}`;
}

export type IssueQuotationInput = {
  gate: StudioGate;
  projectId: string;
  document: DesignDocument;
  costing: unknown;
  marginPercent?: number;
  jobTitle?: string;
  clientName?: string;
  sourceKind?: string;
  /** Optional contact name override for the PDF's Attention line when quote.attention is blank. */
  attentionOverride?: string;
  status?: "draft" | "sent";
};

export type IssuedQuotationResult =
  | {
      ok: true;
      id: string;
      ref: string;
      revision: number;
      refLabel: string;
      filename: string;
      title: string;
      pdfPath: string | null;
      pdf: Buffer;
      grandTotalCents: number;
    }
  | { ok: false; status: number; error: string };

/**
 * Number the quotation, persist its frozen snapshot (sections, elements, lines),
 * generate the A4 PDF, and archive the PDF to the studio-quotations storage bucket.
 */
export async function issueQuotation(input: IssueQuotationInput): Promise<IssuedQuotationResult> {
  const { gate } = input;
  const book = await loadShopPriceBook(gate);
  const margin = clampQuoteMargin(input.marginPercent);
  const baseCosting = readCosting(input.costing);
  const effectiveAttention = baseCosting.quote.attention.trim() || input.attentionOverride?.trim() || "";
  const effectiveCosting =
    effectiveAttention !== baseCosting.quote.attention
      ? { ...baseCosting, quote: { ...baseCosting.quote, attention: effectiveAttention } }
      : baseCosting;

  const figures = quotationFigures(input.document, effectiveCosting, book, margin);
  if (figures.sections.length === 0) {
    return { ok: false, status: 422, error: "Add the stand or its costs before issuing a quotation." };
  }

  const previous = await gate.supabase
    .from("studio_quotations")
    .select("ref, revision")
    .eq("project_id", input.projectId)
    .order("revision", { ascending: false })
    .limit(1)
    .maybeSingle();
  const ref = previous.data?.ref || (await nextQuoteRef(gate.supabase as SupabaseClient));
  const revision = (previous.data?.revision ?? 0) + 1;
  const refLabel = revision > 1 ? `${ref} rev ${revision}` : ref;
  const issuedAt = new Date();
  const title = effectiveCosting.quote.title.trim() || input.jobTitle?.trim() || "Exhibition stand";

  const { data: quotation, error } = await gate.supabase
    .from("studio_quotations")
    .insert({
      project_id: input.projectId,
      ref,
      revision,
      status: input.status ?? "draft",
      origin: "studio",
      source_kind: input.sourceKind || "description",
      title,
      client_name: input.clientName?.trim() || "",
      attention: effectiveCosting.quote.attention,
      currency: "USD",
      vat_percent: effectiveCosting.quote.vatPercent,
      cost_cents: figures.costCents,
      sell_cents: figures.sellCents,
      vat_cents: figures.vatCents,
      grand_total_cents: figures.grandTotalCents,
      validity_days: effectiveCosting.quote.validityDays,
      payment_terms: effectiveCosting.quote.paymentTerms,
      production_days: effectiveCosting.quote.productionDays,
      notes: effectiveCosting.quote.notes,
      margin_percent: margin,
      design: input.document,
      price_book: book,
      issued_at: issuedAt.toISOString(),
    })
    .select("id")
    .single();
  if (error || !quotation) {
    return { ok: false, status: 400, error: error?.message ?? "The quotation could not be saved." };
  }

  const sectionRows = figures.sections.map((section, index) => ({
    quotation_id: quotation.id,
    seq: index + 1,
    code: sectionMark(figures.sections, index),
    kind: section.kind,
    title: section.title,
    measure_qty: section.measureQty,
    measure_unit: section.measureUnit,
    specs: section.specs,
    includes: section.includes,
    excludes: section.excludes,
    sell_cents: section.sellCents,
    cost_cents: sectionCostCents(section, figures.lines),
  }));
  const inserted = await gate.supabase.from("studio_quotation_sections").insert(sectionRows).select("id, seq");
  if (inserted.error || !inserted.data) {
    return { ok: false, status: 400, error: inserted.error?.message ?? "The sections could not be saved." };
  }
  const sectionId = new Map(inserted.data.map((row) => [row.seq as number, row.id as string]));

  const elements = figures.sections.flatMap((section, index) =>
    input.document.parts
      .filter((part) => section.partIds.includes(part.id))
      .map((part) => ({
        quotation_id: quotation.id,
        section_id: sectionId.get(index + 1),
        name: part.name,
        kind: part.kind ?? "built",
        shape: part.shape,
        width_mm: part.width,
        height_mm: part.height,
        depth_mm: part.depth,
        quantity: 1,
        material: part.material ?? null,
        finish: part.color ?? null,
        letters_text: part.label ?? null,
        estimated: false,
      })),
  );
  if (elements.length > 0) {
    const elementInsert = await gate.supabase.from("studio_quotation_elements").insert(elements);
    if (elementInsert.error) return { ok: false, status: 400, error: elementInsert.error.message };
  }

  // A board shared by two items is stored once per item, at that item's share, so totals are not counted twice.
  const lineRows = figures.sections.flatMap((section, index) => {
    const share = new Map(section.allocations.map((row) => [row.key, row.cents]));
    return figures.lines
      .filter((line) => section.lineKeys.includes(line.key) && !line.excluded)
      .map((line) => {
        const cents = share.get(line.key) ?? line.totalCents;
        const part = line.totalCents > 0 ? cents / line.totalCents : 1;
        return {
          quotation_id: quotation.id,
          section_id: sectionId.get(index + 1),
          group: line.group,
          description: line.description,
          quantity: Math.round(line.quantity * part * 1000) / 1000,
          unit: line.unit,
          unit_cost_cents: line.unitCostCents,
          total_cost_cents: cents,
          source: line.source,
          ref: line.ref ?? null,
          reason: line.reason ?? null,
        };
      });
  });
  if (lineRows.length > 0) {
    const lineInsert = await gate.supabase.from("studio_quotation_lines").insert(lineRows);
    if (lineInsert.error) return { ok: false, status: 400, error: lineInsert.error.message };
  }

  const pdf = await buildQuotationPdf({
    ref: refLabel,
    issuedAt,
    jobTitle: title,
    clientName: input.clientName?.trim() || "Client",
    document: input.document,
    quote: effectiveCosting.quote,
    sections: figures.sections,
    sellCents: figures.sellCents,
    vatCents: figures.vatCents,
    grandTotalCents: figures.grandTotalCents,
  });

  const path = `${input.projectId}/${ref}-r${revision}.pdf`;
  const uploaded = await gate.supabase.storage.from("studio-quotations").upload(path, pdf, { contentType: "application/pdf", upsert: true });
  let storedPath: string | null = null;
  if (!uploaded.error) {
    storedPath = path;
    await gate.supabase.from("studio_quotations").update({ pdf_path: path }).eq("id", quotation.id);
  }

  const filename = `${ref}${revision > 1 ? `-r${revision}` : ""}.pdf`;
  return {
    ok: true,
    id: quotation.id as string,
    ref,
    revision,
    refLabel,
    filename,
    title,
    pdfPath: storedPath,
    pdf,
    grandTotalCents: figures.grandTotalCents,
  };
}

export type StoredQuotationPdfResult =
  | {
      ok: true;
      id: string;
      ref: string;
      revision: number;
      refLabel: string;
      filename: string;
      status: string;
      pdf: Buffer;
    }
  | { ok: false; status: number; error: string };

/** Load an already-issued quotation PDF from Supabase Storage (strictly scoped to the project). */
export async function loadStoredQuotationPdf(
  gate: StudioGate,
  input: { quotationId: string; projectId: string },
): Promise<StoredQuotationPdfResult> {
  const { data: row, error } = await gate.supabase
    .from("studio_quotations")
    .select("id, project_id, ref, revision, status, pdf_path")
    .eq("id", input.quotationId)
    .eq("project_id", input.projectId)
    .maybeSingle();

  if (error || !row) {
    return { ok: false, status: 404, error: "The selected quotation could not be found." };
  }
  const pdfPath = typeof row.pdf_path === "string" && row.pdf_path.trim() ? row.pdf_path.trim() : null;
  if (!pdfPath) {
    return { ok: false, status: 422, error: "That quotation has no stored PDF. Issue the current quotation instead." };
  }
  const downloaded = await gate.supabase.storage.from("studio-quotations").download(pdfPath);
  if (downloaded.error || !downloaded.data) {
    return { ok: false, status: 502, error: "Could not download the stored quotation PDF." };
  }
  const ref = String(row.ref || "Quotation");
  const revision = Number(row.revision) || 1;
  const refLabel = revision > 1 ? `${ref} rev ${revision}` : ref;
  const filename = `${ref}${revision > 1 ? `-r${revision}` : ""}.pdf`;
  const pdf = Buffer.from(await downloaded.data.arrayBuffer());
  return {
    ok: true,
    id: String(row.id),
    ref,
    revision,
    refLabel,
    filename,
    status: String(row.status || "draft"),
    pdf,
  };
}
