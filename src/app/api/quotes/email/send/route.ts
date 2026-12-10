import { z } from "zod";
import {
  getResendConfig,
  isValidEmail,
  parseEmailList,
  plainTextToEmailHtml,
  sendResendEmail,
} from "@/lib/email/resend";
import { readDesignBody } from "@/lib/files/read-design";
import { issueQuotation, loadStoredQuotationPdf } from "@/lib/production/issue-quotation";
import { canSendQuotes } from "@/lib/studio/permissions";
import { requireStudio } from "@/lib/studio/server-data";

export const maxDuration = 60;

const sendRequestSchema = z.object({
  projectId: z.string().uuid("Open a saved job before sending a quotation."),
  toEmail: z.string().trim().min(3).max(254),
  toName: z.string().trim().max(160).optional().default(""),
  ccEmails: z.array(z.string().max(254)).max(15).optional().default([]),
  replyTo: z.string().trim().max(254).optional().default(""),
  subject: z.string().trim().min(1, "Enter an email subject.").max(200),
  body: z.string().trim().min(1, "Enter an email message.").max(12000),
  /** Optional ID of an already-issued quotation PDF to attach instead of issuing a new revision. */
  quotationId: z.string().uuid().nullish(),
  /** Live job fields used when issuing a fresh quotation PDF on send. */
  document: z.unknown().optional(),
  costing: z.unknown().optional(),
  marginPercent: z.number().finite().min(0).max(100).optional(),
  jobTitle: z.string().max(200).optional(),
  clientName: z.string().max(160).optional(),
  sourceKind: z.string().max(40).optional(),
});

export async function POST(request: Request) {
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });
  if (!gate.canReadPrices || !canSendQuotes(gate.role)) {
    return Response.json({ error: "Only admins and managers can send quotations." }, { status: 403 });
  }

  const resendConfig = getResendConfig();
  if (!resendConfig.configured) {
    return Response.json(
      {
        error: `Resend is not configured yet. Add ${resendConfig.missing.join(" and ")} to your environment variables.`,
      },
      { status: 503 },
    );
  }

  const raw = await request.json().catch(() => null);
  const parsed = sendRequestSchema.safeParse(raw);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message || "Check the email recipient, subject, and message.";
    return Response.json({ error: firstIssue }, { status: 400 });
  }

  const data = parsed.data;
  if (!isValidEmail(data.toEmail)) {
    return Response.json({ error: "Enter a valid recipient email address." }, { status: 400 });
  }

  const ccParsed = parseEmailList(data.ccEmails);
  if (ccParsed.invalid.length > 0) {
    return Response.json(
      { error: `Invalid CC email address: ${ccParsed.invalid[0]}` },
      { status: 400 },
    );
  }
  const toLower = data.toEmail.toLowerCase();
  const ccList = ccParsed.valid.filter((addr) => addr.toLowerCase() !== toLower);

  const replyTo = data.replyTo ? data.replyTo : gate.email;
  if (replyTo && !isValidEmail(replyTo)) {
    return Response.json({ error: "Enter a valid Reply-To email address." }, { status: 400 });
  }

  // Prepare the PDF attachment: either load an already-issued PDF or issue the current live quotation.
  let quotationId: string;
  let ref: string;
  let revision: number;
  let refLabel: string;
  let filename: string;
  let currentStatus: string;
  let pdf: Buffer;

  if (data.quotationId) {
    const stored = await loadStoredQuotationPdf(gate, {
      quotationId: data.quotationId,
      projectId: data.projectId,
    });
    if (!stored.ok) {
      return Response.json({ error: stored.error }, { status: stored.status });
    }
    quotationId = stored.id;
    ref = stored.ref;
    revision = stored.revision;
    refLabel = stored.refLabel;
    filename = stored.filename;
    currentStatus = stored.status;
    pdf = stored.pdf;
  } else {
    const design = readDesignBody(data.document);
    if ("error" in design) {
      return Response.json({ error: design.error }, { status: design.status });
    }
    const issued = await issueQuotation({
      gate,
      projectId: data.projectId,
      document: design.document,
      costing: data.costing,
      marginPercent: data.marginPercent,
      jobTitle: data.jobTitle,
      clientName: data.clientName,
      sourceKind: data.sourceKind,
      attentionOverride: data.toName,
      status: "draft",
    });
    if (!issued.ok) {
      return Response.json({ error: issued.error }, { status: issued.status });
    }
    quotationId = issued.id;
    ref = issued.ref;
    revision = issued.revision;
    refLabel = issued.refLabel;
    filename = issued.filename;
    currentStatus = "draft";
    pdf = issued.pdf;
  }

  const html = plainTextToEmailHtml(data.body, { quoteRef: refLabel });
  const delivery = await sendResendEmail(
    {
      to: [data.toEmail],
      cc: ccList.length > 0 ? ccList : undefined,
      replyTo: replyTo || undefined,
      subject: data.subject,
      text: data.body,
      html,
      attachments: [
        {
          filename,
          content: pdf,
          contentType: "application/pdf",
        },
      ],
    },
    resendConfig,
  );

  if (!delivery.ok) {
    return Response.json({ error: delivery.error }, { status: delivery.status });
  }

  // Mark the quotation as "sent" if it was still a draft.
  const nextStatus = currentStatus === "draft" ? "sent" : currentStatus;
  if (currentStatus === "draft") {
    await gate.supabase.from("studio_quotations").update({ status: "sent" }).eq("id", quotationId);
  }

  // Record in studio_quotation_emails (best-effort so sending still succeeds even before DB migration).
  const sentAt = new Date().toISOString();
  const logged = await gate.supabase
    .from("studio_quotation_emails")
    .insert({
      quotation_id: quotationId,
      project_id: data.projectId,
      sent_by: gate.userId,
      to_email: data.toEmail,
      to_name: data.toName,
      cc_emails: ccList,
      reply_to: replyTo || "",
      subject: data.subject,
      body: data.body,
      attachment_filename: filename,
      resend_id: delivery.id,
      sent_at: sentAt,
    })
    .select("id")
    .maybeSingle();

  return Response.json({
    ok: true,
    resendId: delivery.id,
    emailId: logged.data?.id ?? null,
    sentAt,
    quotation: {
      id: quotationId,
      ref,
      revision,
      refLabel,
      filename,
      status: nextStatus,
    },
  });
}
