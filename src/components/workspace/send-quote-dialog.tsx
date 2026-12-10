"use client";

import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  FileText,
  History,
  Mail,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  UserPlus,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { BrandMark } from "@/components/workspace/brand";
import { ClientPicker, type ChatClient } from "@/components/workspace/client-picker";
import { formatCents } from "@/lib/format";
import {
  getClients,
  getServerClients,
  newId,
  subscribeClients,
  updateClient,
  type Client,
  type ClientContact,
} from "@/lib/studio/clients";
import { ensureClientsSynced, getActiveChatId, getActiveProjectId } from "@/lib/studio/cloud";
import {
  draftQuoteEmail,
  listQuotes,
  loadQuoteEmailContext,
  sendQuoteEmail,
  type IssuedQuote,
  type QuoteEmailContext,
  type SentQuoteEmail,
} from "@/lib/studio/quotes";
import { useCanReadPrices } from "@/lib/studio/use-access";
import type { CostLine, Costing } from "@/lib/systems/costing";
import type { DesignDocument } from "@/lib/systems/modular/schema";
import { clientSections, quoteTotals, sectionSizeText } from "@/lib/systems/sections";

const SIMPLE_EMAIL_RE = /^[^\s@<>,"']+@[^\s@<>,"']+\.[^\s@<>,"']{2,}$/;

function formatShortDate(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  return new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function quoteFilename(quote: Pick<IssuedQuote, "ref" | "revision">): string {
  return `${quote.ref}${quote.revision > 1 ? `-r${quote.revision}` : ""}.pdf`;
}

function quoteRefLabel(quote: Pick<IssuedQuote, "ref" | "revision">): string {
  return quote.revision > 1 ? `${quote.ref} rev ${quote.revision}` : quote.ref;
}

function resolveInitialContact(client: Client | null, attention: string): ClientContact | null {
  const contacts = client?.contacts ?? [];
  const attentionNeedle = attention.trim().toLowerCase();
  if (attentionNeedle) {
    const byAttention = contacts.find((c) => c.email.trim() && c.name.trim().toLowerCase() === attentionNeedle);
    if (byAttention) return byAttention;
  }
  return contacts.find((c) => c.email.trim()) ?? null;
}

export type SendQuoteDialogProps = {
  open: boolean;
  onClose: () => void;
  /** Optional pre-selected already-issued quotation to attach instead of issuing a fresh revision. */
  initialQuotationId?: string | null;
  jobTitle: string;
  client: ChatClient;
  onChangeClient: (client: ChatClient) => void;
  document: DesignDocument;
  costing: Costing;
  lines: CostLine[];
  marginPercent: number;
  sourceKind: string;
  senderDisplayName?: string;
  senderEmail?: string;
  blocked?: boolean;
  blockedHint?: string;
  ensureJob: (initial: { title: string }) => Promise<string | null>;
};

export function SendQuoteDialog(props: SendQuoteDialogProps) {
  const canReadPrices = useCanReadPrices();
  if (!props.open || !canReadPrices) return null;
  return <SendQuoteDialogBody key={props.initialQuotationId || "live"} {...props} />;
}

function SendQuoteDialogBody({
  onClose,
  initialQuotationId = null,
  jobTitle,
  client,
  onChangeClient,
  document,
  costing,
  lines,
  marginPercent,
  sourceKind,
  senderDisplayName = "",
  senderEmail = "",
  blocked = false,
  blockedHint,
  ensureJob,
}: SendQuoteDialogProps) {
  const clients = useSyncExternalStore(subscribeClients, getClients, getServerClients);

  const matchedClient: Client | null = useMemo(() => {
    if (client.id) {
      const byId = clients.find((item) => item.id === client.id);
      if (byId) return byId;
    }
    const needle = client.name.trim().toLowerCase();
    if (!needle) return null;
    return clients.find((item) => item.name.trim().toLowerCase() === needle) ?? null;
  }, [clients, client.id, client.name]);

  const initialContact = useMemo(
    () => resolveInitialContact(matchedClient, costing.quote.attention),
    // Computed for initial mount defaults; subsequent picks update state directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const pricedSections = useMemo(
    () => clientSections(document, lines, marginPercent, costing.quote, costing.sections),
    [document, lines, marginPercent, costing.quote, costing.sections],
  );
  const totals = useMemo(
    () => quoteTotals(pricedSections, costing.quote.vatPercent),
    [pricedSections, costing.quote.vatPercent],
  );
  const heading = costing.quote.title.trim() || jobTitle.trim() || "Exhibition stand";

  const [contextLoading, setContextLoading] = useState(true);
  const [contextError, setContextError] = useState<string | null>(null);
  const [emailContext, setEmailContext] = useState<QuoteEmailContext | null>(null);
  const [issuedQuotes, setIssuedQuotes] = useState<IssuedQuote[]>([]);

  // Attachment mode: "live" issues current quote PDF on send; otherwise attaches an existing quotation ID.
  const [attachmentId, setAttachmentId] = useState<string>(() => initialQuotationId || "live");

  // Recipient & options
  const [selectedContactId, setSelectedContactId] = useState<string | null>(() => initialContact?.id ?? null);
  const [toEmail, setToEmail] = useState(() => initialContact?.email.trim() ?? "");
  const [toName, setToName] = useState(() => initialContact?.name.trim() ?? costing.quote.attention.trim());
  const [toRole, setToRole] = useState(() => initialContact?.role.trim() ?? "");
  const [showCcReply, setShowCcReply] = useState(false);
  const [ccMe, setCcMe] = useState(false);
  const [ccText, setCcText] = useState("");
  const [replyTo, setReplyTo] = useState(senderEmail);

  // Inline quick-add contact or missing email editor
  const [addingContact, setAddingContact] = useState(false);
  const [newContactName, setNewContactName] = useState("");
  const [newContactRole, setNewContactRole] = useState("");
  const [newContactEmail, setNewContactEmail] = useState("");
  const [editingEmailForId, setEditingEmailForId] = useState<string | null>(null);
  const [inlineContactEmail, setInlineContactEmail] = useState("");

  // Email draft
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [instruction, setInstruction] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);

  // Sending & confirmation
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sentResult, setSentResult] = useState<{
    refLabel: string;
    filename: string;
    toName: string;
    toEmail: string;
  } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const selectedIssuedQuote = useMemo(
    () => (attachmentId !== "live" ? issuedQuotes.find((item) => item.id === attachmentId) ?? null : null),
    [attachmentId, issuedQuotes],
  );

  async function requestAiDraft(opts?: {
    contactName?: string;
    contactRole?: string;
    senderName?: string;
    customInstruction?: string;
    refine?: boolean;
    quoteRef?: string | null;
    clientNameOverride?: string;
  }) {
    setDraftError(null);
    setDrafting(true);
    try {
      const effectiveContactName = opts?.contactName ?? toName;
      const effectiveContactRole = opts?.contactRole ?? toRole;
      const resolvedRef =
        opts?.quoteRef !== undefined
          ? opts.quoteRef
          : selectedIssuedQuote
            ? quoteRefLabel(selectedIssuedQuote)
            : null;
      const resolvedClientName = opts?.clientNameOverride ?? (matchedClient?.name || client.name || "");
      const resolvedSender = opts?.senderName ?? (emailContext?.senderName || senderDisplayName || "");

      const drafted = await draftQuoteEmail({
        projectId: getActiveProjectId(),
        chatId: getActiveChatId(),
        clientName: resolvedClientName,
        contactName: effectiveContactName,
        contactRole: effectiveContactRole,
        senderName: resolvedSender,
        jobTitle: heading,
        quoteRef: resolvedRef,
        sections: pricedSections.map((section) => ({
          title: section.title,
          size: section.jobWide ? "" : sectionSizeText(document, section.partIds),
          sellCents: section.sellCents,
        })),
        sellCents: totals.sellCents,
        vatPercent: costing.quote.vatPercent,
        vatCents: totals.vatCents,
        grandTotalCents: totals.grandTotalCents,
        validityDays: costing.quote.validityDays,
        productionDays: costing.quote.productionDays,
        paymentTerms: costing.quote.paymentTerms,
        notes: costing.quote.notes,
        instruction: opts?.customInstruction ?? instruction.trim(),
        currentSubject: opts?.refine ? subject : undefined,
        currentBody: opts?.refine ? body : undefined,
      });
      setSubject(drafted.subject);
      setBody(drafted.body);
    } catch (error) {
      setDraftError(error instanceof Error ? error.message : "AI could not write the email.");
    } finally {
      setDrafting(false);
    }
  }

  // Load Resend config, history, and issued quotes on mount. AI only writes when the user clicks Write.
  useEffect(() => {
    const projectId = getActiveProjectId();
    let live = true;

    async function hydrate() {
      try {
        const [ctx, quotes] = await Promise.all([
          loadQuoteEmailContext(projectId),
          projectId ? listQuotes(projectId) : Promise.resolve([] as IssuedQuote[]),
        ]);
        if (!live) return;
        setEmailContext(ctx);
        if (ctx.senderEmail) setReplyTo((prev) => prev || ctx.senderEmail);
        const withPdf = quotes.filter((q) => q.pdf_path || q.id === initialQuotationId);
        setIssuedQuotes(withPdf);
        if (initialQuotationId && !withPdf.some((q) => q.id === initialQuotationId)) {
          setAttachmentId("live");
        }
      } catch (error) {
        if (live) setContextError(error instanceof Error ? error.message : "Could not load email configuration.");
      } finally {
        if (live) setContextLoading(false);
      }
    }

    void hydrate();
    return () => {
      live = false;
    };
    // Run once on dialog mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Esc closes modal
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !sending) {
        event.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sending, onClose]);

  function pickContact(contact: ClientContact) {
    setSendError(null);
    if (!contact.email.trim()) {
      setEditingEmailForId(contact.id);
      setInlineContactEmail("");
      return;
    }
    setEditingEmailForId(null);
    setSelectedContactId(contact.id);
    const nextName = contact.name.trim();
    const nextRole = contact.role.trim();
    setToEmail(contact.email.trim());
    setToName(nextName);
    setToRole(nextRole);
  }

  function saveInlineContactEmail(contact: ClientContact) {
    const cleaned = inlineContactEmail.trim();
    if (!SIMPLE_EMAIL_RE.test(cleaned) || !matchedClient) return;
    updateClient(matchedClient.id, (current) => ({
      ...current,
      contacts: current.contacts.map((item) => (item.id === contact.id ? { ...item, email: cleaned } : item)),
    }));
    void ensureClientsSynced();
    setEditingEmailForId(null);
    setInlineContactEmail("");
    setSelectedContactId(contact.id);
    const nextName = contact.name.trim();
    const nextRole = contact.role.trim();
    setToEmail(cleaned);
    setToName(nextName);
    setToRole(nextRole);
  }

  function saveNewContact() {
    const emailClean = newContactEmail.trim();
    const nameClean = newContactName.trim();
    const roleClean = newContactRole.trim();
    if (!SIMPLE_EMAIL_RE.test(emailClean)) return;
    const resolvedName = nameClean || emailClean.split("@")[0];
    if (matchedClient) {
      const created: ClientContact = {
        id: newId("contact"),
        name: resolvedName,
        role: roleClean,
        phone: "",
        email: emailClean,
      };
      updateClient(matchedClient.id, (current) => ({
        ...current,
        contacts: [...current.contacts, created],
      }));
      void ensureClientsSynced();
      setSelectedContactId(created.id);
      setToEmail(created.email);
      setToName(created.name);
      setToRole(created.role);
    } else {
      setSelectedContactId(null);
      setToEmail(emailClean);
      setToName(resolvedName);
      setToRole(roleClean);
    }
    setAddingContact(false);
    setNewContactName("");
    setNewContactRole("");
    setNewContactEmail("");
  }

  function addContactToCc(email: string) {
    const clean = email.trim();
    if (!clean) return;
    const existing = ccText
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (existing.some((item) => item.toLowerCase() === clean.toLowerCase())) return;
    setCcText([...existing, clean].join(", "));
  }

  async function handleSend() {
    setSendError(null);
    if (attachmentId === "live" && blocked) {
      setSendError(blockedHint || "Fix blocking issues in Checks before sending this quotation.");
      return;
    }
    const cleanedTo = toEmail.trim();
    if (!SIMPLE_EMAIL_RE.test(cleanedTo)) {
      setSendError("Pick a contact or enter a valid recipient email address.");
      return;
    }
    if (!subject.trim()) {
      setSendError("Enter an email subject.");
      return;
    }
    if (!body.trim()) {
      setSendError("Enter an email message.");
      return;
    }
    if (attachmentId === "live" && pricedSections.length === 0) {
      setSendError("Add the stand or its costs before sending a quotation.");
      return;
    }

    setSending(true);
    try {
      let projectId = getActiveProjectId();
      if (!projectId) {
        projectId = await ensureJob({ title: heading });
      }
      if (!projectId) {
        throw new Error("Could not save the job before sending the quotation.");
      }

      const ccList = ccText
        .split(/[,;\n]+/)
        .map((item) => item.trim())
        .filter(Boolean);
      const effectiveSenderEmail = emailContext?.senderEmail || senderEmail;
      if (ccMe && effectiveSenderEmail && !ccList.some((c) => c.toLowerCase() === effectiveSenderEmail.toLowerCase())) {
        ccList.push(effectiveSenderEmail);
      }

      const result = await sendQuoteEmail({
        projectId,
        toEmail: cleanedTo,
        toName: toName.trim(),
        ccEmails: ccList,
        replyTo: replyTo.trim(),
        subject: subject.trim(),
        body: body.trim(),
        ...(attachmentId !== "live"
          ? { quotationId: attachmentId }
          : {
              document,
              costing,
              marginPercent,
              jobTitle: heading,
              clientName: matchedClient?.name || client.name || "",
              sourceKind,
            }),
      });

      setSentResult({
        refLabel: result.quotation.refLabel,
        filename: result.quotation.filename,
        toName: toName.trim(),
        toEmail: cleanedTo,
      });

      const nextEntry: SentQuoteEmail = {
        id: result.resendId,
        quotationId: result.quotation.id,
        toEmail: cleanedTo,
        toName: toName.trim(),
        ccEmails: ccList,
        subject: subject.trim(),
        attachmentFilename: result.quotation.filename,
        sentAt: result.sentAt,
      };
      setEmailContext((prev) => (prev ? { ...prev, history: [nextEntry, ...prev.history] } : prev));
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "Could not send the quotation email.");
    } finally {
      setSending(false);
    }
  }

  const contacts = matchedClient?.contacts ?? [];
  const otherContactsWithEmail = contacts.filter(
    (c) => c.email.trim() && c.email.trim().toLowerCase() !== toEmail.trim().toLowerCase(),
  );
  const emailConfigured = emailContext?.emailConfigured ?? false;
  const canSubmit =
    !sending &&
    !drafting &&
    !contextLoading &&
    emailConfigured &&
    SIMPLE_EMAIL_RE.test(toEmail.trim()) &&
    Boolean(subject.trim()) &&
    Boolean(body.trim()) &&
    (attachmentId !== "live" || (pricedSections.length > 0 && !blocked));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="send-quote-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !sending) onClose();
      }}
    >
      <div className="animate-pop flex max-h-[min(90dvh,840px)] w-full max-w-[680px] flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-pop">
        {/* Header */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-panel px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden="true"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-accent-line/60 bg-accent-soft/80 text-accent"
            >
              <Mail size={15} strokeWidth={2.1} />
            </span>
            <div className="min-w-0">
              <h2 id="send-quote-title" className="truncate text-[14.5px] font-semibold leading-tight tracking-tight text-ink">
                Send quotation
              </h2>
              <p className="mt-0.5 truncate text-[11.5px] leading-tight text-muted">
                {matchedClient?.name || client.name || "No client selected"} · {heading} ·{" "}
                <span className="font-mono font-medium text-ink">{formatCents(totals.grandTotalCents)}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            aria-label="Close send quotation dialog"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink disabled:opacity-40"
          >
            <X size={16} strokeWidth={2.1} aria-hidden="true" />
          </button>
        </header>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-bg px-5 py-4">
          {sentResult ? (
            <div className="rounded-2xl border border-success/30 bg-panel p-6 text-center shadow-soft">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-success/12 text-success">
                <CheckCircle2 size={24} strokeWidth={2.1} aria-hidden="true" />
              </span>
              <h3 className="mt-3 text-[15px] font-semibold text-ink">Quotation sent</h3>
              <p className="mt-1.5 text-[13px] leading-5 text-muted">
                Sent <span className="font-mono font-medium text-ink">{sentResult.filename}</span> to{" "}
                <span className="font-medium text-ink">
                  {sentResult.toName ? `${sentResult.toName} (${sentResult.toEmail})` : sentResult.toEmail}
                </span>
                .
              </p>
              <p className="mt-1 text-xs text-subtle">
                Status updated to <span className="font-medium text-ink">Sent</span> and logged on this job.
              </p>
              <div className="mt-5 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSentResult(null);
                    setSendError(null);
                  }}
                  className="btn btn-secondary px-3.5 py-2 text-xs"
                >
                  Send to another contact
                </button>
                <button type="button" onClick={onClose} className="btn btn-primary px-4 py-2 text-xs">
                  Done
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Resend setup notice if not configured */}
              {!contextLoading && emailContext && !emailContext.emailConfigured ? (
                <div className="flex items-start gap-2.5 rounded-xl border border-warn/40 bg-warn-soft/60 px-3.5 py-3 text-xs text-ink">
                  <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
                  <div className="min-w-0 space-y-1">
                    <p className="font-semibold">Connect Resend to send emails</p>
                    <p className="leading-5 text-muted">
                      Add{" "}
                      {emailContext.missingEnv.map((key, idx) => (
                        <span key={key}>
                          {idx > 0 ? " and " : ""}
                          <code className="rounded bg-panel px-1 py-0.5 font-mono text-[11px] text-ink">{key}</code>
                        </span>
                      ))}{" "}
                      to your <code className="rounded bg-panel px-1 py-0.5 font-mono text-[11px] text-ink">.env</code> / Vercel
                      environment variables. You can reuse the same Resend API key and verified domain from your ProInk website.
                    </p>
                  </div>
                </div>
              ) : null}

              {contextError ? (
                <p className="rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
                  {contextError}
                </p>
              ) : null}

              {/* 1. Recipient & Client Contacts */}
              <section className="rounded-xl border border-line bg-panel p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-ink">To</span>
                    <ClientPicker
                      value={client}
                      onChange={(nextClient) => {
                        onChangeClient(nextClient);
                        setSelectedContactId(null);
                        setEditingEmailForId(null);
                      }}
                      variant="composer"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setAddingContact((prev) => !prev)}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-panel px-2 text-[11.5px] font-medium text-muted transition-colors hover:bg-raised hover:text-ink"
                    >
                      <UserPlus size={12} aria-hidden="true" />
                      {addingContact ? "Cancel" : "Add contact"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCcReply((prev) => !prev)}
                      className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11.5px] font-medium transition-colors ${
                        showCcReply || ccMe || ccText.trim()
                          ? "border-accent-line/70 bg-accent-soft/75 text-accent"
                          : "border-line bg-panel text-muted hover:bg-raised hover:text-ink"
                      }`}
                    >
                      CC / Reply-To
                      <ChevronDown
                        size={12}
                        className={`transition-transform ${showCcReply ? "rotate-180" : ""}`}
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                </div>

                {/* Client contacts chips */}
                {matchedClient ? (
                  contacts.length > 0 ? (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {contacts.map((contact) => {
                        const hasEmail = Boolean(contact.email.trim());
                        const isSelected =
                          selectedContactId === contact.id ||
                          (hasEmail && contact.email.trim().toLowerCase() === toEmail.trim().toLowerCase());
                        return (
                          <button
                            key={contact.id}
                            type="button"
                            onClick={() => pickContact(contact)}
                            className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                              isSelected
                                ? "border-accent bg-accent-soft/80 text-accent"
                                : hasEmail
                                  ? "border-line bg-raised/40 text-ink hover:border-line-strong hover:bg-raised"
                                  : "border-dashed border-line bg-raised/20 text-muted hover:border-line-strong hover:text-ink"
                            }`}
                          >
                            <span className="min-w-0">
                              <span className="block font-medium leading-tight">
                                {contact.name || "Unnamed contact"}
                                {contact.role ? <span className="ml-1 font-normal text-muted">· {contact.role}</span> : null}
                              </span>
                              <span className="block font-mono text-[11px] leading-tight text-muted">
                                {hasEmail ? contact.email : "No email — click to add"}
                              </span>
                            </span>
                            {isSelected ? <Check size={13} strokeWidth={2.5} className="shrink-0" aria-hidden="true" /> : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-muted">
                      No saved contacts for {matchedClient.name} yet. Click <span className="font-medium text-ink">Add contact</span> or type an email below.
                    </p>
                  )
                ) : (
                  <p className="mt-2 text-xs text-muted">
                    Pick a client above to choose from their contacts, or type a recipient email directly below.
                  </p>
                )}

                {/* Inline missing-email fixer for a contact */}
                {editingEmailForId && matchedClient ? (
                  <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-accent-line/60 bg-accent-soft/30 p-2">
                    <input
                      type="email"
                      value={inlineContactEmail}
                      onChange={(event) => setInlineContactEmail(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          const target = contacts.find((c) => c.id === editingEmailForId);
                          if (target) saveInlineContactEmail(target);
                        }
                      }}
                      placeholder={`Add email for ${contacts.find((c) => c.id === editingEmailForId)?.name || "contact"}…`}
                      autoFocus
                      className="field min-w-0 flex-1 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={!SIMPLE_EMAIL_RE.test(inlineContactEmail.trim())}
                      onClick={() => {
                        const target = contacts.find((c) => c.id === editingEmailForId);
                        if (target) saveInlineContactEmail(target);
                      }}
                      className="btn btn-primary h-7.5 px-2.5 text-xs"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingEmailForId(null)}
                      className="btn btn-secondary h-7.5 px-2 text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                ) : null}

                {/* Inline Add Contact form */}
                {addingContact ? (
                  <div className="mt-2.5 grid grid-cols-1 gap-2 rounded-lg border border-line bg-raised/40 p-2.5 sm:grid-cols-3">
                    <input
                      type="text"
                      value={newContactName}
                      onChange={(event) => setNewContactName(event.target.value)}
                      placeholder="Contact name"
                      className="field py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={newContactRole}
                      onChange={(event) => setNewContactRole(event.target.value)}
                      placeholder="Role (optional)"
                      className="field py-1.5 text-xs"
                    />
                    <div className="flex items-center gap-1.5">
                      <input
                        type="email"
                        value={newContactEmail}
                        onChange={(event) => setNewContactEmail(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            saveNewContact();
                          }
                        }}
                        placeholder="email@company.com"
                        className="field min-w-0 flex-1 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        disabled={!SIMPLE_EMAIL_RE.test(newContactEmail.trim())}
                        onClick={saveNewContact}
                        className="btn btn-primary h-8 shrink-0 px-2.5 text-xs"
                      >
                        <Plus size={12.5} aria-hidden="true" />
                        Save
                      </button>
                    </div>
                  </div>
                ) : null}

                {/* Direct To email + name inputs */}
                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1.4fr]">
                  <label className="text-[11px] font-medium text-muted">
                    Contact name
                    <input
                      type="text"
                      value={toName}
                      onChange={(event) => {
                        setToName(event.target.value);
                        setSelectedContactId(null);
                      }}
                      placeholder="e.g. Samir"
                      className="field mt-1 py-1.5 text-[13px]"
                    />
                  </label>
                  <label className="text-[11px] font-medium text-muted">
                    Recipient email
                    <input
                      type="email"
                      value={toEmail}
                      onChange={(event) => {
                        setToEmail(event.target.value);
                        setSelectedContactId(null);
                      }}
                      placeholder="name@company.com"
                      className="field mt-1 py-1.5 font-mono text-[13px]"
                    />
                  </label>
                </div>

                {/* Optional CC & Reply-To */}
                {showCcReply ? (
                  <div className="mt-3 space-y-2.5 border-t border-line/70 pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-ink">
                        <input
                          type="checkbox"
                          checked={ccMe}
                          onChange={(event) => setCcMe(event.target.checked)}
                          className="h-3.5 w-3.5 rounded border-line accent-accent"
                        />
                        <span>
                          Send me a copy
                          {emailContext?.senderEmail || senderEmail ? (
                            <span className="ml-1 font-mono text-[11px] text-muted">
                              ({emailContext?.senderEmail || senderEmail})
                            </span>
                          ) : null}
                        </span>
                      </label>
                      {otherContactsWithEmail.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="text-[11px] text-subtle">Add CC:</span>
                          {otherContactsWithEmail.map((contact) => (
                            <button
                              key={contact.id}
                              type="button"
                              onClick={() => addContactToCc(contact.email)}
                              className="rounded-md border border-line bg-raised/50 px-1.5 py-0.5 text-[11px] text-muted transition-colors hover:bg-raised hover:text-ink"
                            >
                              + {contact.name || contact.email}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <label className="text-[11px] font-medium text-muted">
                        CC (comma-separated)
                        <input
                          type="text"
                          value={ccText}
                          onChange={(event) => setCcText(event.target.value)}
                          placeholder="colleague@company.com"
                          className="field mt-1 py-1.5 font-mono text-xs"
                        />
                      </label>
                      <label className="text-[11px] font-medium text-muted">
                        Reply-To
                        <input
                          type="email"
                          value={replyTo}
                          onChange={(event) => setReplyTo(event.target.value)}
                          placeholder={senderEmail || "you@proink.com"}
                          className="field mt-1 py-1.5 font-mono text-xs"
                        />
                      </label>
                    </div>
                  </div>
                ) : null}
              </section>

              {/* 2. Attached Quotation PDF */}
              <section className="rounded-xl border border-line bg-panel p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-danger/25 bg-danger-soft text-danger">
                      <FileText size={15} strokeWidth={2} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                        <Paperclip size={12} className="text-muted" aria-hidden="true" />
                        {selectedIssuedQuote ? quoteFilename(selectedIssuedQuote) : "Current quotation PDF"}
                      </p>
                      <p className="mt-0.5 truncate text-[11.5px] text-muted">
                        {selectedIssuedQuote
                          ? `Stored PDF · ${quoteRefLabel(selectedIssuedQuote)}${
                              selectedIssuedQuote.grand_total_cents != null
                                ? ` · ${formatCents(selectedIssuedQuote.grand_total_cents)}`
                                : ""
                            }`
                          : `Auto-numbered & archived on send · ${pricedSections.length} ${
                              pricedSections.length === 1 ? "item" : "items"
                            } · ${formatCents(totals.grandTotalCents)}`}
                      </p>
                    </div>
                  </div>
                  {issuedQuotes.length > 0 ? (
                    <select
                      aria-label="Choose PDF to attach"
                      value={attachmentId}
                      onChange={(event) => setAttachmentId(event.target.value)}
                      className="rounded-lg border border-line bg-raised/50 px-2.5 py-1.5 text-xs font-medium text-ink outline-none focus:border-accent-line"
                    >
                      <option value="live">Issue fresh PDF from current quote</option>
                      {issuedQuotes.map((item) => (
                        <option key={item.id} value={item.id}>
                          Attach {quoteFilename(item)} ({item.status})
                        </option>
                      ))}
                    </select>
                  ) : null}
                </div>
                {attachmentId === "live" && blocked ? (
                  <p className="mt-2.5 rounded-lg border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-xs text-danger">
                    {blockedHint || "Fix blocking issues in Checks before sending this quotation."}
                  </p>
                ) : null}
              </section>

              {/* 3. AI Email Writer + Editable Subject & Body */}
              <section className="rounded-xl border border-line bg-panel p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <Sparkles size={13.5} className="text-accent" aria-hidden="true" />
                    <span>Email message</span>
                    {drafting ? (
                      <span className="ml-1 inline-flex items-center gap-1.5 font-normal text-accent">
                        <BrandMark size={12} spinning />
                        AI writing…
                      </span>
                    ) : null}
                  </div>
                  {subject.trim() || body.trim() ? (
                    <button
                      type="button"
                      disabled={drafting || sending}
                      onClick={() => void requestAiDraft({ customInstruction: instruction.trim(), refine: false })}
                      className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line bg-panel px-2.5 text-[11.5px] font-medium text-muted transition-colors hover:bg-raised hover:text-ink disabled:opacity-45"
                    >
                      <RefreshCw size={11.5} className={drafting ? "animate-spin" : ""} aria-hidden="true" />
                      Regenerate
                    </button>
                  ) : null}
                </div>

                {/* Quick AI instruction bar */}
                <form
                  className="mt-2.5 flex items-center gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!drafting) {
                      void requestAiDraft({
                        customInstruction: instruction.trim(),
                        refine: Boolean(subject.trim() || body.trim()),
                      });
                    }
                  }}
                >
                  <input
                    type="text"
                    value={instruction}
                    onChange={(event) => setInstruction(event.target.value)}
                    disabled={drafting || sending}
                    placeholder="Optional note for AI (e.g. shorter, write in French, mention installation date)…"
                    className="field min-w-0 flex-1 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={drafting || sending}
                    className="btn btn-secondary h-8 shrink-0 px-3 text-xs"
                  >
                    <Sparkles size={12.5} className="text-accent" aria-hidden="true" />
                    {subject.trim() || body.trim() ? "Rewrite" : "Write"}
                  </button>
                </form>

                {draftError ? (
                  <p className="mt-2 rounded-lg border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-xs text-danger">
                    {draftError}
                  </p>
                ) : null}

                <div className="mt-3 space-y-2.5">
                  <label className="block text-[11px] font-medium text-muted">
                    Subject
                    <input
                      type="text"
                      value={subject}
                      onChange={(event) => setSubject(event.target.value)}
                      disabled={sending}
                      placeholder="Quotation for exhibition stand…"
                      className="field mt-1 py-1.5 text-[13px] font-medium"
                    />
                  </label>
                  <label className="block text-[11px] font-medium text-muted">
                    Message
                    <textarea
                      value={body}
                      onChange={(event) => setBody(event.target.value)}
                      disabled={sending}
                      rows={9}
                      placeholder="Type your email or click Write above to have AI draft it…"
                      className="field mt-1 resize-y py-2 text-[13px] leading-relaxed"
                    />
                  </label>
                </div>
              </section>

              {/* 4. Sent history on this job */}
              {emailContext && emailContext.history.length > 0 ? (
                <section className="rounded-xl border border-line bg-panel">
                  <button
                    type="button"
                    onClick={() => setHistoryOpen((prev) => !prev)}
                    className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-muted transition-colors hover:text-ink"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <History size={13} aria-hidden="true" />
                      Sent emails on this job ({emailContext.history.length})
                    </span>
                    <ChevronDown
                      size={13}
                      className={`transition-transform ${historyOpen ? "rotate-180" : ""}`}
                      aria-hidden="true"
                    />
                  </button>
                  {historyOpen ? (
                    <ul className="divide-y divide-line border-t border-line px-3.5">
                      {emailContext.history.map((item) => (
                        <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                          <div className="min-w-0">
                            <p className="truncate font-medium text-ink">
                              {item.toName ? `${item.toName} (${item.toEmail})` : item.toEmail}
                            </p>
                            <p className="truncate text-[11px] text-muted">{item.subject}</p>
                          </div>
                          <div className="shrink-0 text-right">
                            {item.attachmentFilename ? (
                              <span className="block font-mono text-[11px] text-ink">{item.attachmentFilename}</span>
                            ) : null}
                            <span className="block text-[10.5px] text-subtle">{formatShortDate(item.sentAt)}</span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </section>
              ) : null}

              {sendError ? (
                <p className="rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
                  {sendError}
                </p>
              ) : null}
            </>
          )}
        </div>

        {/* Footer */}
        {!sentResult ? (
          <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line bg-panel px-5 py-3">
            <p className="min-w-0 truncate text-[11.5px] text-muted">
              {emailContext?.fromEmail ? (
                <>
                  From <span className="font-mono text-ink">{emailContext.fromEmail}</span>
                </>
              ) : contextLoading ? (
                "Checking Resend connection…"
              ) : (
                "Resend not connected"
              )}
            </p>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={sending}
                className="btn btn-secondary h-8.5 px-3.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!canSubmit}
                onClick={() => void handleSend()}
                className="btn btn-primary h-8.5 px-4 text-xs"
              >
                {sending ? <BrandMark size={14} spinning onAccent /> : <Send size={13.5} strokeWidth={2.1} aria-hidden="true" />}
                {sending ? "Sending…" : "Send quotation"}
              </button>
            </div>
          </footer>
        ) : null}
      </div>
    </div>
  );
}
