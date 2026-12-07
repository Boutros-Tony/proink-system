import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import { assistantPrompt } from "@/lib/ai/assistant-prompt";
import { hasCorrectionSignal } from "@/lib/ai/learn-lessons";
import { isSkillId, storedModeForSkill } from "@/lib/ai/skills";
import {
  formatChatTranscript,
  formatClientContext,
  formatLessonsSection,
  formatLocationSize,
  matchClients,
  type ClientProfile,
  type StudioLesson,
} from "./memory";

const SAMPLE_CLIENTS: ClientProfile[] = [
  {
    id: "c-1",
    name: "Spinneys Lebanon",
    marginPercent: 25,
    photoCount: 3,
    unassignedPhotoCount: 1,
    contacts: [
      { name: "Samir Haddad", role: "Operations Manager", phone: "+961 3 123 456", email: "samir@spinneys.com" },
    ],
    locations: [
      { place: "Dbayeh", spot: "Main Entrance", widthMm: 1200, heightMm: 2200, depthMm: 500, notes: "Power outlet on left pillar", photoCount: 2 },
      { place: "Hazmieh", spot: "Aisle 4", widthMm: 800, heightMm: 1800, depthMm: 400 },
    ],
  },
  {
    id: "c-2",
    name: "Café Krönung",
    marginPercent: 20,
    contacts: [{ name: "Maya Karam", role: "Brand Lead", phone: "70-987-654", email: "maya@kronung.lb" }],
    locations: [{ place: "ABC Verdun", spot: "Ground Floor Kiosk", widthMm: 3000, heightMm: 2500, depthMm: 2000 }],
  },
];

describe("studio memory helpers", () => {
  it("formats client context with margin, contacts, notes, photo counts, and location sizes in mm and cm", () => {
    expect(formatClientContext(null)).toBe("");
    const text = formatClientContext(SAMPLE_CLIENTS[0]);
    expect(text).toContain("<client-context>");
    expect(text).toContain("Spinneys Lebanon");
    expect(text).toContain("Default margin: 25%");
    expect(text).toContain("Samir Haddad");
    expect(text).toContain("+961 3 123 456");
    expect(text).toContain("Dbayeh — Main Entrance");
    expect(text).toContain("W 1200 mm (120 cm)");
    expect(text).toContain("notes: Power outlet on left pillar");
    expect(text).toContain("2 site photos");
    expect(text).toContain("Unassigned location photos on file: 1 photo");
    expect(formatLocationSize({ widthMm: 0, heightMm: 0, depthMm: 0 })).toBe("size not recorded");
  });

  it("matches clients by name, accent-folded name, contact, phone digits, or location", () => {
    expect(matchClients(SAMPLE_CLIENTS, "")).toHaveLength(2);
    expect(matchClients(SAMPLE_CLIENTS, "spinneys")[0]?.id).toBe("c-1");
    expect(matchClients(SAMPLE_CLIENTS, "kronung")[0]?.id).toBe("c-2");
    expect(matchClients(SAMPLE_CLIENTS, "Samir")[0]?.id).toBe("c-1");
    expect(matchClients(SAMPLE_CLIENTS, "70987654")[0]?.id).toBe("c-2");
    expect(matchClients(SAMPLE_CLIENTS, "Dbayeh")[0]?.id).toBe("c-1");
    expect(matchClients(SAMPLE_CLIENTS, "ABC Verdun")[0]?.id).toBe("c-2");
    expect(matchClients(SAMPLE_CLIENTS, "xyz-unknown-company")).toHaveLength(0);
  });

  it("formats only active lessons split into shop and client sections", () => {
    const lessons: StudioLesson[] = [
      {
        id: "l-1",
        scope: "shop",
        clientId: null,
        clientName: "",
        category: "pricing",
        mistake: "Forgot LED driver on backlit headers.",
        rule: "Always include an LED power supply whenever a header is backlit.",
        status: "active",
        source: "chat_tool",
        sourceChatId: null,
        createdAt: "",
        updatedAt: "",
      },
      {
        id: "l-2",
        scope: "client",
        clientId: "c-1",
        clientName: "Spinneys Lebanon",
        category: "client",
        mistake: "",
        rule: "Night-time installation only after 10 PM.",
        status: "active",
        source: "manual",
        sourceChatId: null,
        createdAt: "",
        updatedAt: "",
      },
      {
        id: "l-3",
        scope: "shop",
        clientId: null,
        clientName: "",
        category: "general",
        mistake: "Draft mistake",
        rule: "Should not appear while draft.",
        status: "draft",
        source: "backfill",
        sourceChatId: null,
        createdAt: "",
        updatedAt: "",
      },
    ];

    const out = formatLessonsSection(lessons, "Spinneys Lebanon");
    expect(out).toContain("<learned-lessons>");
    expect(out).toContain("Always include an LED power supply");
    expect(out).toContain("Night-time installation only after 10 PM.");
    expect(out).not.toContain("Should not appear while draft.");
  });

  it("builds compact chat transcripts including askUser Q&A, cost edits, and foreman findings", () => {
    const messages = [
      {
        id: "m1",
        role: "user",
        parts: [
          { type: "text", text: "Price a 120 cm stand for Spinneys Dbayeh" },
          { type: "file", filename: "sketch.pdf", mediaType: "application/pdf", url: "sb://a/b" },
        ],
      },
      {
        id: "m2",
        role: "assistant",
        parts: [
          {
            type: "tool-askUser",
            toolCallId: "t1",
            state: "output-available",
            input: {
              questions: [
                {
                  id: "q1",
                  prompt: "Is the header lit?",
                  options: [
                    { id: "yes", label: "Yes, backlit LED (recommended)" },
                    { id: "no", label: "No lighting" },
                  ],
                },
              ],
            },
            output: { answers: [{ id: "q1", selected: ["yes"] }] },
          },
          {
            type: "tool-editCosts",
            toolCallId: "t2",
            state: "output-available",
            input: {},
            output: { done: ["Hooks: quantity 40"] },
          },
          {
            type: "tool-inspect",
            toolCallId: "t3",
            state: "output-available",
            input: {},
            output: {
              inspection: {
                summary: "1 finding",
                findings: [{ severity: "serious", problem: "Hooks protrude 50 mm past side", fix: "Use 15 cm hooks" }],
              },
            },
          },
          { type: "text", text: "Updated hooks to 40 pcs." },
        ],
      },
    ] as unknown as UIMessage[];

    const digest = formatChatTranscript(messages);
    expect(digest).toContain("[attached file: sketch.pdf]");
    expect(digest).toContain("Q: Is the header lit? -> A: Yes, backlit LED (recommended)");
    expect(digest).toContain("[edited costs: Hooks: quantity 40]");
    expect(digest).toContain("Hooks protrude 50 mm past side");
    expect(digest).toContain("Updated hooks to 40 pcs.");
  });

  it("detects correction signals accurately without triggering on single-turn chats", () => {
    const singleTurn = [
      { id: "1", role: "user", parts: [{ type: "text", text: "Never use 12 mm MDF" }] },
      { id: "2", role: "assistant", parts: [{ type: "text", text: "Got it." }] },
    ] as unknown as UIMessage[];
    expect(hasCorrectionSignal(singleTurn)).toBe(false);

    const corrected = [
      { id: "1", role: "user", parts: [{ type: "text", text: "Price a gondola stand" }] },
      { id: "2", role: "assistant", parts: [{ type: "text", text: "Priced at $400." }] },
      { id: "3", role: "user", parts: [{ type: "text", text: "No, you forgot the LED power supply, always include it" }] },
    ] as unknown as UIMessage[];
    expect(hasCorrectionSignal(corrected)).toBe(true);
  });

  it("registers the assistant skill cleanly without breaking stored DB mode mapping", () => {
    expect(isSkillId("assistant")).toBe(true);
    expect(storedModeForSkill("assistant")).toBe("quote");
    const prompt = assistantPrompt({ client: SAMPLE_CLIENTS[0], lessons: [], pastQuotes: false });
    expect(prompt).toContain("lookupClient");
    expect(prompt).toContain("Spinneys Lebanon");
  });
});
