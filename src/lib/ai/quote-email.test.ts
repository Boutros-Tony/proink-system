import { describe, expect, it } from "vitest";
import { buildQuoteEmailPrompt, parseQuoteEmailDraft } from "./quote-email";

describe("quote email AI drafter", () => {
  it("builds a grounded prompt containing client, contact, items, totals, and instructions", () => {
    const prompt = buildQuoteEmailPrompt({
      clientName: "Spinneys",
      contactName: "Samir Haddad",
      contactRole: "Marketing Manager",
      senderName: "Tony",
      jobTitle: "Dbayeh Entrance Display",
      quoteRef: "PI117328",
      sections: [
        { title: "Island Display Stand", size: "2m x 1.2m x 2.4m height", sellCents: 240000 },
        { title: "Installation and transport", sellCents: 35000 },
      ],
      sellCents: 275000,
      vatPercent: 11,
      vatCents: 30250,
      grandTotalCents: 305250,
      validityDays: 2,
      productionDays: 15,
      paymentTerms: "70% on approval, 30% on installation",
      instruction: "Keep it short and mention Friday installation.",
    });

    expect(prompt).toContain("Client company: Spinneys");
    expect(prompt).toContain("Recipient contact: Samir Haddad (Marketing Manager)");
    expect(prompt).toContain("Quotation ref: PI117328");
    expect(prompt).toContain("Island Display Stand (2m x 1.2m x 2.4m height): $2,400.00");
    expect(prompt).toContain("Grand Total (TTC): $3,052.50");
    expect(prompt).toContain("Keep it short and mention Friday installation.");
  });

  it("parses raw and markdown-fenced JSON drafts cleanly", () => {
    const raw = JSON.stringify({
      subject: "Quotation PI117328 — Dbayeh Entrance Display",
      body: "Dear Samir,\n\nPlease find attached our quotation.\n\nBest regards,\nTony\nProInk",
    });
    expect(parseQuoteEmailDraft(raw)).toEqual({
      subject: "Quotation PI117328 — Dbayeh Entrance Display",
      body: "Dear Samir,\n\nPlease find attached our quotation.\n\nBest regards,\nTony\nProInk",
    });

    const fenced = "```json\n{\"subject\": \"Quote for Stand\", \"body\": \"Hello!\"}\n```";
    expect(parseQuoteEmailDraft(fenced)).toEqual({
      subject: "Quote for Stand",
      body: "Hello!",
    });

    expect(parseQuoteEmailDraft("not json at all")).toBeNull();
    expect(parseQuoteEmailDraft('{"subject":"","body":"hi"}')).toBeNull();
  });
});
