import { QUOTATION_FOOTER } from "@/lib/systems/sections";

const EMAIL_RE = /^[^\s@<>,"']+@[^\s@<>,"']+\.[^\s@<>,"']{2,}$/;
const RESEND_ENDPOINT = "https://api.resend.com/emails";

export type ResendConfig = {
  configured: boolean;
  missing: string[];
  apiKey: string | null;
  fromAddress: string | null;
};

/**
 * Resolve Resend credentials from environment variables.
 * Supports reusing the exact same RESEND_API_KEY and verified sender domain from the public website.
 */
export function getResendConfig(env: Record<string, string | undefined> = process.env): ResendConfig {
  const apiKey = env.RESEND_API_KEY?.trim() || null;
  const rawFrom = (env.RESEND_FROM_EMAIL || env.RESEND_FROM || env.EMAIL_FROM || "").trim();
  const fromAddress = rawFrom ? formatFromAddress(rawFrom) : null;
  const missing: string[] = [];
  if (!apiKey) missing.push("RESEND_API_KEY");
  if (!fromAddress) missing.push("RESEND_FROM_EMAIL");
  return {
    configured: Boolean(apiKey && fromAddress),
    missing,
    apiKey,
    fromAddress,
  };
}

/** Accept either "Name <email@domain.com>" or bare "email@domain.com" (auto-wrapped as ProInk <email>). */
export function formatFromAddress(raw: string): string | null {
  const trimmed = raw.trim().replace(/[\r\n]+/g, " ");
  if (!trimmed) return null;
  const angle = trimmed.match(/^(.+?)\s*<([^<>]+)>$/);
  if (angle) {
    const label = angle[1].trim().replace(/^["']|["']$/g, "");
    const addr = angle[2].trim();
    if (!isValidEmail(addr)) return null;
    return label ? `${label} <${addr}>` : addr;
  }
  if (!isValidEmail(trimmed)) return null;
  return `ProInk <${trimmed}>`;
}

export function isValidEmail(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 254) return false;
  return EMAIL_RE.test(trimmed);
}

/** Deduplicate and validate a list of email strings (supports comma/semicolon-separated entries). */
export function parseEmailList(input: string | string[] | null | undefined): { valid: string[]; invalid: string[] } {
  const items = Array.isArray(input)
    ? input.flatMap((entry) => String(entry ?? "").split(/[,;\n]+/))
    : typeof input === "string"
      ? input.split(/[,;\n]+/)
      : [];
  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const cleaned = raw.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (isValidEmail(cleaned)) valid.push(cleaned);
    else invalid.push(cleaned);
  }
  return { valid, invalid };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Convert plain-text email body into a clean, client-ready HTML email while preserving paragraph breaks. */
export function plainTextToEmailHtml(body: string, options?: { quoteRef?: string }): string {
  const normalized = body.replace(/\r\n/g, "\n").trim();
  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map(
      (block) =>
        `<p style="margin:0 0 14px 0;line-height:1.6;color:#1a1814;font-size:14px;">${escapeHtml(block).replace(/\n/g, "<br />")}</p>`,
    )
    .join("\n");

  const refBadge = options?.quoteRef
    ? `<p style="margin:20px 0 0 0;font-size:12px;color:#6b6560;">Reference: <strong style="color:#1a1814;">${escapeHtml(options.quoteRef)}</strong></p>`
    : "";

  return [
    "<!doctype html>",
    '<html><body style="margin:0;padding:0;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;">',
    '<div style="max-width:620px;margin:0 auto;padding:24px 20px;">',
    paragraphs,
    refBadge,
    `<hr style="margin:24px 0 12px 0;border:none;border-top:1px solid #e5e2dc;" />`,
    `<p style="margin:0;font-size:11px;line-height:1.5;color:#6b6560;">${escapeHtml(QUOTATION_FOOTER)}</p>`,
    "</div>",
    "</body></html>",
  ].join("\n");
}

export type ResendAttachment = {
  filename: string;
  content: Buffer;
  contentType?: string;
};

export type SendResendEmailInput = {
  to: string[];
  cc?: string[];
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
  attachments?: ResendAttachment[];
  from?: string;
};

export type SendResendEmailResult =
  | { ok: true; id: string }
  | { ok: false; error: string; status: number };

/** Send an email with optional attachments via the Resend REST API. */
export async function sendResendEmail(
  input: SendResendEmailInput,
  config: ResendConfig = getResendConfig(),
  fetchImpl: typeof fetch = fetch,
): Promise<SendResendEmailResult> {
  if (!config.configured || !config.apiKey || !config.fromAddress) {
    return {
      ok: false,
      status: 503,
      error: `Email sending is not configured yet. Add ${config.missing.join(" and ")} to your environment variables.`,
    };
  }

  const from = input.from ? formatFromAddress(input.from) ?? config.fromAddress : config.fromAddress;
  const payload: Record<string, unknown> = {
    from,
    to: input.to,
    subject: input.subject.trim(),
    text: input.text,
    html: input.html,
  };
  if (input.cc && input.cc.length > 0) payload.cc = input.cc;
  if (input.replyTo && isValidEmail(input.replyTo)) payload.reply_to = input.replyTo.trim();
  if (input.attachments && input.attachments.length > 0) {
    payload.attachments = input.attachments.map((file) => ({
      filename: file.filename,
      content: file.content.toString("base64"),
      ...(file.contentType ? { content_type: file.contentType } : {}),
    }));
  }

  try {
    const response = await fetchImpl(RESEND_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    const data = (await response.json().catch(() => null)) as { id?: string; message?: string; error?: string } | null;
    if (!response.ok) {
      const message =
        (typeof data?.message === "string" && data.message.trim()) ||
        (typeof data?.error === "string" && data.error.trim()) ||
        `Resend rejected the email (${response.status}).`;
      return { ok: false, status: response.status >= 400 && response.status < 600 ? response.status : 502, error: message };
    }

    return { ok: true, id: typeof data?.id === "string" && data.id ? data.id : "sent" };
  } catch (error) {
    return {
      ok: false,
      status: 502,
      error: error instanceof Error ? error.message : "Could not reach Resend to send the email.",
    };
  }
}
