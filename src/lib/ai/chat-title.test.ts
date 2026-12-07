import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import { buildTitlePrompt, cleanGeneratedTitle, extractTitleSignals } from "./chat-title-context";

describe("cleanGeneratedTitle", () => {
  it("strips quotes, markdown, prefixes, and trailing punctuation", () => {
    expect(cleanGeneratedTitle(`Title: **"Chupa Chups Metal Stand."**`)).toBe("Chupa Chups Metal Stand");
    expect(cleanGeneratedTitle("  - Nescafé Gold 3-Shelf Stand!  \nExtra explanation")).toBe("Nescafé Gold 3-Shelf Stand");
  });

  it("trims long titles cleanly at a word boundary without ellipses", () => {
    const out = cleanGeneratedTitle("Chupa Chups Freestanding Metal Display Stand With Header And Four Shelves");
    expect(out).not.toBeNull();
    expect(out!.length).toBeLessThanOrEqual(48);
    expect(out!.endsWith("...")).toBe(false);
  });

  it("rejects empty or generic placeholder titles", () => {
    expect(cleanGeneratedTitle("")).toBeNull();
    expect(cleanGeneratedTitle("New chat")).toBeNull();
    expect(cleanGeneratedTitle("Untitled")).toBeNull();
    expect(cleanGeneratedTitle("Stand")).toBeNull();
  });
});

describe("extractTitleSignals and buildTitlePrompt", () => {
  it("extracts filenames, user text, and assistant reply while skipping timeout boilerplate", () => {
    const messages: UIMessage[] = [
      {
        id: "u1",
        role: "user",
        parts: [
          { type: "file", mediaType: "application/pdf", filename: "Chupa_chups_metal_stand_Sim_293.pdf", url: "sb://studio-attachments/x" },
          { type: "text", text: "lets price this stand from the attached pdf" },
        ],
      },
      {
        id: "a1",
        role: "assistant",
        parts: [{ type: "text", text: "The model took longer than 5 minutes, so the reply was stopped." }],
      },
      {
        id: "u2",
        role: "user",
        parts: [{ type: "text", text: "continue" }],
      },
      {
        id: "a2",
        role: "assistant",
        parts: [{ type: "text", text: "Priced:\n- 300 Chupa Chups metal floor stands, 45 × 40 × 175 cm." }],
      },
    ];

    const signals = extractTitleSignals(messages, { clientName: "Spinneys", mode: "quote" });
    expect(signals.userTexts).toEqual(["lets price this stand from the attached pdf"]);
    expect(signals.assistantTexts).toEqual(["Priced: - 300 Chupa Chups metal floor stands, 45 × 40 × 175 cm."]);
    expect(signals.filenames).toEqual(["Chupa_chups_metal_stand_Sim_293.pdf"]);

    const prompt = buildTitlePrompt(signals);
    expect(prompt).toContain("Client: Spinneys");
    expect(prompt).toContain("Chupa_chups_metal_stand_Sim_293.pdf");
    expect(prompt).toContain("300 Chupa Chups metal floor stands");
  });

  it("drops generic screenshot filenames when a meaningful filename is present", () => {
    const prompt = buildTitlePrompt({
      userTexts: ["price this booth"],
      assistantTexts: [],
      filenames: ["Screenshot 2026-11-12.png", "Marathon Stand.png"],
    });
    expect(prompt).toContain("Marathon Stand.png");
    expect(prompt).not.toContain("Screenshot 2026-11-12.png");
  });

  it("returns null when there are no signals", () => {
    expect(buildTitlePrompt({ userTexts: [], assistantTexts: [], filenames: [] })).toBeNull();
  });
});
