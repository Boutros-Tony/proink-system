import { describe, expect, it, vi } from "vitest";
import {
  formatFromAddress,
  getResendConfig,
  isValidEmail,
  parseEmailList,
  plainTextToEmailHtml,
  sendResendEmail,
} from "./resend";

describe("resend email utilities", () => {
  it("resolves config and reports missing env vars cleanly", () => {
    const empty = getResendConfig({});
    expect(empty.configured).toBe(false);
    expect(empty.missing).toEqual(["RESEND_API_KEY", "RESEND_FROM_EMAIL"]);

    const configured = getResendConfig({
      RESEND_API_KEY: "re_test_123",
      RESEND_FROM_EMAIL: "quotes@proink.com",
    });
    expect(configured.configured).toBe(true);
    expect(configured.missing).toEqual([]);
    expect(configured.fromAddress).toBe("ProInk <quotes@proink.com>");

    const named = getResendConfig({
      RESEND_API_KEY: "re_test_123",
      RESEND_FROM: "ProInk Studio <sales@proink.com>",
    });
    expect(named.configured).toBe(true);
    expect(named.fromAddress).toBe("ProInk Studio <sales@proink.com>");
  });

  it("validates and formats email addresses", () => {
    expect(isValidEmail("samir@client.com")).toBe(true);
    expect(isValidEmail("not-an-email")).toBe(false);
    expect(formatFromAddress("quotes@proink.com")).toBe("ProInk <quotes@proink.com>");
    expect(formatFromAddress('"ProInk" <quotes@proink.com>')).toBe("ProInk <quotes@proink.com>");
    expect(formatFromAddress("bad")).toBeNull();

    const parsed = parseEmailList("a@b.com, A@B.com; c@d.com, invalid@");
    expect(parsed.valid).toEqual(["a@b.com", "c@d.com"]);
    expect(parsed.invalid).toEqual(["invalid@"]);
  });

  it("escapes HTML and preserves paragraphs in generated email HTML", () => {
    const html = plainTextToEmailHtml("Hi <Samir>,\n\nPlease find quote & details.\nLine 2", { quoteRef: "PI117328" });
    expect(html).toContain("Hi &lt;Samir&gt;,");
    expect(html).toContain("Please find quote &amp; details.<br />Line 2");
    expect(html).toContain("PI117328");
  });

  it("posts base64 PDF attachment, cc, and reply_to to Resend API", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "email_123" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const pdfBytes = Buffer.from("%PDF-1.4 test");
    const result = await sendResendEmail(
      {
        to: ["samir@client.com"],
        cc: ["manager@proink.com"],
        replyTo: "tony@proink.com",
        subject: "Quotation PI117328 — Exhibition Stand",
        text: "Dear Samir,\n\nPlease find attached our quotation.",
        html: "<p>Dear Samir</p>",
        attachments: [{ filename: "PI117328.pdf", content: pdfBytes, contentType: "application/pdf" }],
      },
      {
        configured: true,
        missing: [],
        apiKey: "re_test_key",
        fromAddress: "ProInk <quotes@proink.com>",
      },
      fetchMock as unknown as typeof fetch,
    );

    expect(result).toEqual({ ok: true, id: "email_123" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer re_test_key");
    const sentBody = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(sentBody.from).toBe("ProInk <quotes@proink.com>");
    expect(sentBody.to).toEqual(["samir@client.com"]);
    expect(sentBody.cc).toEqual(["manager@proink.com"]);
    expect(sentBody.reply_to).toBe("tony@proink.com");
    expect(sentBody.attachments).toEqual([
      {
        filename: "PI117328.pdf",
        content: pdfBytes.toString("base64"),
        content_type: "application/pdf",
      },
    ]);
  });

  it("surfaces Resend API errors cleanly", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: "Domain is not verified" }), {
        status: 422,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const result = await sendResendEmail(
      {
        to: ["samir@client.com"],
        subject: "Quote",
        text: "Hello",
        html: "<p>Hello</p>",
      },
      {
        configured: true,
        missing: [],
        apiKey: "re_test_key",
        fromAddress: "ProInk <quotes@proink.com>",
      },
      fetchMock as unknown as typeof fetch,
    );

    expect(result).toEqual({ ok: false, status: 422, error: "Domain is not verified" });
  });
});
