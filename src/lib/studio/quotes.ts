import type { Costing } from "@/lib/systems/costing";
import type { DesignDocument } from "@/lib/systems/modular/schema";
import { getActiveProjectId } from "@/lib/studio/cloud";

/** A quotation that was downloaded or sent for the client. Each issue is numbered and kept. */
export type IssuedQuote = {
  id: string;
  ref: string;
  revision: number;
  status: string;
  title: string;
  grand_total_cents: number | null;
  pdf_path?: string | null;
  issued_at?: string | null;
};

export type SentQuoteEmail = {
  id: string;
  quotationId: string | null;
  toEmail: string;
  toName: string;
  ccEmails: string[];
  subject: string;
  attachmentFilename: string;
  sentAt: string;
};

export type QuoteEmailContext = {
  emailConfigured: boolean;
  missingEnv: string[];
  fromEmail: string | null;
  senderName: string;
  senderEmail: string;
  history: SentQuoteEmail[];
};

export const QUOTE_STATUSES = ["draft", "sent", "won", "lost", "cancelled"] as const;

const listeners = new Set<() => void>();

export function subscribeQuotes(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyQuotesChanged() {
  listeners.forEach((listener) => listener());
}

export async function listQuotes(projectId: string): Promise<IssuedQuote[]> {
  const response = await fetch(`/api/quotes?projectId=${encodeURIComponent(projectId)}`);
  if (!response.ok) return [];
  const payload = (await response.json().catch(() => null)) as { quotes?: IssuedQuote[] } | null;
  return payload?.quotes ?? [];
}

export async function setQuoteStatus(id: string, status: string) {
  await fetch("/api/quotes", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id, status }),
  });
}

/** Number the quotation, keep a copy on the job, and download the PDF. */
export async function issueQuote(input: {
  projectId?: string;
  document: DesignDocument;
  costing: Costing;
  marginPercent: number;
  jobTitle: string;
  clientName: string;
  sourceKind: string;
}) {
  const projectId = input.projectId ?? getActiveProjectId();
  if (!projectId) throw new Error("Save the quote before downloading the quotation.");
  const response = await fetch("/api/quotes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...input, projectId }),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(payload?.error ?? "The quotation could not be prepared.");
  }
  const blob = await response.blob();
  const name = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] || "quotation.pdf";
  const link = window.document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
  notifyQuotesChanged();
}

export async function loadQuoteEmailContext(projectId: string | null): Promise<QuoteEmailContext> {
  const url = projectId ? `/api/quotes/email?projectId=${encodeURIComponent(projectId)}` : "/api/quotes/email";
  const response = await fetch(url);
  const payload = (await response.json().catch(() => null)) as (Partial<QuoteEmailContext> & { error?: string }) | null;
  if (!response.ok) {
    throw new Error(payload?.error ?? "Could not load email settings.");
  }
  return {
    emailConfigured: Boolean(payload?.emailConfigured),
    missingEnv: Array.isArray(payload?.missingEnv) ? payload.missingEnv : [],
    fromEmail: typeof payload?.fromEmail === "string" ? payload.fromEmail : null,
    senderName: typeof payload?.senderName === "string" ? payload.senderName : "",
    senderEmail: typeof payload?.senderEmail === "string" ? payload.senderEmail : "",
    history: Array.isArray(payload?.history) ? payload.history : [],
  };
}

export async function draftQuoteEmail(input: {
  projectId?: string | null;
  chatId?: string | null;
  clientName: string;
  contactName: string;
  contactRole?: string;
  senderName?: string;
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
}): Promise<{ subject: string; body: string }> {
  const response = await fetch("/api/quotes/email/draft", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...input,
      projectId: input.projectId ?? undefined,
      chatId: input.chatId ?? undefined,
    }),
  });
  const payload = (await response.json().catch(() => null)) as { subject?: string; body?: string; error?: string } | null;
  if (!response.ok || !payload?.subject || !payload?.body) {
    throw new Error(payload?.error ?? "Could not write the email draft.");
  }
  return { subject: payload.subject, body: payload.body };
}

export async function sendQuoteEmail(input: {
  projectId: string;
  toEmail: string;
  toName?: string;
  ccEmails?: string[];
  replyTo?: string;
  subject: string;
  body: string;
  quotationId?: string | null;
  document?: DesignDocument;
  costing?: Costing;
  marginPercent?: number;
  jobTitle?: string;
  clientName?: string;
  sourceKind?: string;
}): Promise<{
  ok: true;
  resendId: string;
  sentAt: string;
  quotation: { id: string; ref: string; revision: number; refLabel: string; filename: string; status: string };
}> {
  const response = await fetch("/api/quotes/email/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  const payload = (await response.json().catch(() => null)) as {
    ok?: boolean;
    resendId?: string;
    sentAt?: string;
    quotation?: { id: string; ref: string; revision: number; refLabel: string; filename: string; status: string };
    error?: string;
  } | null;
  if (!response.ok || !payload?.ok || !payload.quotation) {
    throw new Error(payload?.error ?? "The quotation email could not be sent.");
  }
  notifyQuotesChanged();
  return {
    ok: true,
    resendId: payload.resendId ?? "sent",
    sentAt: payload.sentAt ?? new Date().toISOString(),
    quotation: payload.quotation,
  };
}
