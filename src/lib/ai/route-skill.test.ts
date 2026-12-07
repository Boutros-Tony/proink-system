import type { UIMessage } from "ai";
import { describe, expect, it, vi } from "vitest";
import { createEmptyDesign } from "../systems/modular/patch";
import type { DesignDocument, ScenePart } from "../systems/modular/schema";
import { allowedSkillsForJob, buildSkillRouterPrompt, parseRoutedSkill, routeSkill } from "./route-skill";

function userMsg(text: string, extra: Partial<UIMessage> = {}): UIMessage {
  return {
    id: "u1",
    role: "user",
    parts: text ? [{ type: "text", text }] : [],
    ...extra,
  };
}

function assistantMsg(text: string): UIMessage {
  return { id: "a1", role: "assistant", parts: [{ type: "text", text }] };
}

function withPart(assembled = false): DesignDocument {
  const part: ScenePart = {
    id: "p1",
    name: "Header",
    shape: "box",
    x: 0,
    y: 0,
    z: 0,
    width: 1000,
    height: 400,
    depth: 18,
    material: "paint",
  };
  return { ...createEmptyDesign(), parts: [part], ...(assembled ? { assembled: true } : {}) };
}

describe("route-skill", () => {
  it("restricts assemble and check until cut-list parts exist", () => {
    expect(allowedSkillsForJob(createEmptyDesign())).toEqual(["pricing", "simulation", "cut_list", "assistant"]);
    expect(allowedSkillsForJob(withPart())).toEqual(["pricing", "simulation", "cut_list", "assemble", "check", "assistant"]);
  });

  it("parses exact ids, aliases, markdown formatting, and falls back safely", () => {
    const emptyAllowed = allowedSkillsForJob(createEmptyDesign());
    expect(parseRoutedSkill("cut_list", emptyAllowed, "pricing")).toBe("cut_list");
    expect(parseRoutedSkill("`assistant`.", emptyAllowed, "pricing")).toBe("assistant");
    expect(parseRoutedSkill("Cut List", emptyAllowed, "pricing")).toBe("cut_list");
    // Disallowed skill on empty job falls back safely.
    expect(parseRoutedSkill("assemble", emptyAllowed, "pricing")).toBe("pricing");
    expect(parseRoutedSkill("nonsense", emptyAllowed, "simulation")).toBe("simulation");
  });

  it("bypasses LLM routing with 0 ms fast-paths for explicit actions, continuations, and askUser replies", async () => {
    const classify = vi.fn(async () => "assistant");
    const doc = withPart(true);

    // Explicit button click / toggle.
    expect(
      await routeSkill({
        currentSkill: "simulation",
        explicit: true,
        document: doc,
        hasPricedCosts: true,
        hasSimulation: false,
        messages: [userMsg("what is Jacobs phone?")],
        classify,
      }),
    ).toBe("simulation");

    // Continuation / trailing assistant message.
    expect(
      await routeSkill({
        currentSkill: "assemble",
        document: doc,
        hasPricedCosts: true,
        hasSimulation: false,
        messages: [userMsg("Assemble"), assistantMsg("Working...")],
        classify,
      }),
    ).toBe("assemble");

    expect(classify).not.toHaveBeenCalled();
  });

  it("routes free-typed messages using job state and conversation context, and falls back on classifier error", async () => {
    const doc = withPart(true);
    const classify = vi.fn(async () => "cut_list");

    const skill = await routeSkill({
      currentSkill: "assemble",
      document: doc,
      hasPricedCosts: true,
      hasSimulation: false,
      messages: [
        userMsg("those 2 pieces should be merged"),
        assistantMsg("They were split because the header was 10 mm PVC."),
        userMsg("ok fix it"),
      ],
      classify,
    });
    expect(skill).toBe("cut_list");
    expect(classify).toHaveBeenCalledTimes(1);

    const prompt = buildSkillRouterPrompt({
      currentSkill: "assemble",
      allowed: allowedSkillsForJob(doc),
      document: doc,
      hasPricedCosts: true,
      hasSimulation: false,
      messages: [userMsg("merge these", { metadata: { mentions: [{ id: "p1", kind: "piece", label: "Header", ids: ["p1"] }] } })],
    });
    expect(prompt).toContain("[mentioned pieces: Header]");
    expect(prompt).toContain("Assembled in 3D: yes");

    // Classifier error falls back cleanly to currentSkill without throwing.
    const failing = vi.fn(async () => {
      throw new Error("timeout");
    });
    expect(
      await routeSkill({
        currentSkill: "pricing",
        document: createEmptyDesign(),
        hasPricedCosts: false,
        hasSimulation: false,
        messages: [userMsg("hello")],
        classify: failing,
      }),
    ).toBe("pricing");
  });
});
