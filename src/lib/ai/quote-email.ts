import { formatCents } from "@/lib/format";

export type QuoteEmailDraftContext = {
  clientName: string;
  contactName: string;
  contactRole?: string;
  senderName: string;
  jobTitle: string;
  quoteRef?: string | null;
  sections: Array<{ title: string; size?: string; sellCents: number }>;
  sellCents: number;
  vatPercent: number;
  vatCents: number;
  grandTotalCents: number;
  validityDays: number;
  productionDays: number;
  paymentTerms: string;
  notes?: string;
  instruction?: string;
  currentSubject?: string;
  currentBody?: string;
};

export type QuoteEmailDraft = {
  subject: string;
  body: string;
};

export const QUOTE_EMAIL_SYSTEM_PROMPT = `You write concise, polished client quotation emails for ProInk, a custom exhibition stands and display joinery studio based in Lebanon.

Rules:
- Output ONLY valid JSON matching {"subject": "...", "body": "..."} with no markdown code fences or extra text.
- Write in natural, warm, professional business English unless the user's instruction asks for another language (such as French or Arabic).
- Address the recipient politely by name when known (e.g., "Dear Samir," or "Hi Samir,"); if no contact name is provided, use "Dear Team," or "Hello,".
- Keep the email brief and easy to scan (2–4 short paragraphs, ~80–160 words):
  1. Reference the attached quotation PDF (and Ref number if already assigned) for the project/stand title.
  2. Briefly highlight the scope/items and the total amount (clearly noting HTC / VAT / TTC when VAT > 0, or USD total when VAT is 0) plus the production timeframe if helpful.
  3. Invite them to review and reply with approval or any adjustments.
- End with a clean sign-off using the sender's name and "ProInk" (do NOT invent phone numbers, titles, or website URLs not provided).
- Never invent prices, discounts, deadlines, or terms that are not in the provided quotation data.
- If the user provides an instruction (e.g., shorter, more casual, mention a date, French), follow it faithfully while keeping all quotation figures accurate.`;

export function buildQuoteEmailPrompt(ctx: QuoteEmailDraftContext): string {
  const lines: string[] = [];
  lines.push(`Client company: ${ctx.clientName.trim() || "Client"}`);
  lines.push(
    `Recipient contact: ${ctx.contactName.trim() || "(unspecified)"}${ctx.contactRole?.trim() ? ` (${ctx.contactRole.trim()})` : ""}`,
  );
  lines.push(`Sender name: ${ctx.senderName.trim() || "ProInk Team"}`);
  lines.push(`Quotation title: ${ctx.jobTitle.trim() || "Exhibition stand"}`);
  if (ctx.quoteRef?.trim()) lines.push(`Quotation ref: ${ctx.quoteRef.trim()}`);

  if (ctx.sections.length > 0) {
    lines.push("Quotation items:");
    for (const item of ctx.sections.slice(0, 12)) {
      const sizePart = item.size?.trim() ? ` (${item.size.trim()})` : "";
      lines.push(`- ${item.title}${sizePart}: ${formatCents(item.sellCents)}`);
    }
  }

  lines.push(`Subtotal (HTC): ${formatCents(ctx.sellCents)}`);
  if (ctx.vatPercent > 0) {
    lines.push(`VAT (${ctx.vatPercent}%): ${formatCents(ctx.vatCents)}`);
    lines.push(`Grand Total (TTC): ${formatCents(ctx.grandTotalCents)}`);
  } else {
    lines.push(`Total (USD): ${formatCents(ctx.grandTotalCents)}`);
  }
  lines.push(`Production timeframe: ${ctx.productionDays} working days upon approval`);
  lines.push(`Validity: ${ctx.validityDays} days`);
  if (ctx.paymentTerms.trim()) lines.push(`Payment terms: ${ctx.paymentTerms.trim()}`);
  if (ctx.notes?.trim()) lines.push(`Quotation notes: ${ctx.notes.trim()}`);

  if (ctx.currentSubject?.trim() || ctx.currentBody?.trim()) {
    lines.push("");
    lines.push("Current draft to refine:");
    if (ctx.currentSubject?.trim()) lines.push(`Subject: ${ctx.currentSubject.trim()}`);
    if (ctx.currentBody?.trim()) lines.push(`Body:\n${ctx.currentBody.trim()}`);
  }

  if (ctx.instruction?.trim()) {
    lines.push("");
    lines.push(`Additional instruction from sender: ${ctx.instruction.trim()}`);
  }

  return lines.join("\n");
}

/** Parse the model's JSON email draft cleanly (tolerates fenced JSON or leading/trailing whitespace). */
export function parseQuoteEmailDraft(raw: string): QuoteEmailDraft | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : trimmed).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
    const subject = typeof parsed.subject === "string" ? parsed.subject.replace(/[\r\n]+/g, " ").trim().slice(0, 200) : "";
    const body = typeof parsed.body === "string" ? parsed.body.replace(/\r\n/g, "\n").trim().slice(0, 12000) : "";
    if (!subject || !body) return null;
    return { subject, body };
  } catch {
    return null;
  }
}
