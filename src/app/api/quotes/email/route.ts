import { getResendConfig } from "@/lib/email/resend";
import { canSendQuotes } from "@/lib/studio/permissions";
import { requireStudio } from "@/lib/studio/server-data";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  const gate = await requireStudio();
  if (!gate) return Response.json({ error: "Sign in required." }, { status: 401 });
  if (!gate.canReadPrices || !canSendQuotes(gate.role)) {
    return Response.json({ error: "Only admins and managers can send quotations." }, { status: 403 });
  }

  const projectId = new URL(request.url).searchParams.get("projectId")?.trim() || "";
  const resend = getResendConfig();

  const { data: profile } = await gate.supabase
    .from("studio_profiles")
    .select("full_name")
    .eq("id", gate.userId)
    .maybeSingle();

  const senderName =
    (typeof profile?.full_name === "string" && profile.full_name.trim()) ||
    (gate.email ? gate.email.split("@")[0].replace(/[._-]+/g, " ") : "ProInk Team");

  let history: Array<{
    id: string;
    quotationId: string | null;
    toEmail: string;
    toName: string;
    ccEmails: string[];
    subject: string;
    attachmentFilename: string;
    sentAt: string;
  }> = [];

  if (projectId && UUID_RE.test(projectId)) {
    const { data, error } = await gate.supabase
      .from("studio_quotation_emails")
      .select("id, quotation_id, to_email, to_name, cc_emails, subject, attachment_filename, sent_at")
      .eq("project_id", projectId)
      .order("sent_at", { ascending: false })
      .limit(12);
    // Gracefully ignore missing-table errors if the migration has not been applied yet.
    if (!error && Array.isArray(data)) {
      history = data.map((row) => ({
        id: String(row.id),
        quotationId: typeof row.quotation_id === "string" ? row.quotation_id : null,
        toEmail: String(row.to_email ?? ""),
        toName: String(row.to_name ?? ""),
        ccEmails: Array.isArray(row.cc_emails) ? row.cc_emails.map(String) : [],
        subject: String(row.subject ?? ""),
        attachmentFilename: String(row.attachment_filename ?? ""),
        sentAt: String(row.sent_at ?? ""),
      }));
    }
  }

  return Response.json({
    emailConfigured: resend.configured,
    missingEnv: resend.missing,
    fromEmail: resend.fromAddress,
    senderName,
    senderEmail: gate.email,
    history,
  });
}
