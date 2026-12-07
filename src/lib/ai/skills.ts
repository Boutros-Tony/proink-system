import type { DesignDocument } from "../systems/modular/schema";
import { rulesSection } from "./build-rules";
import { footRailSection, plinthSection, standStructureSection } from "./fixtures";
import type { Effort } from "./models";
import { signageSection } from "./signage";

export const SKILL_IDS = ["pricing", "cut_list", "assemble", "check", "simulation", "assistant"] as const;
export type SkillId = (typeof SKILL_IDS)[number];

export type SkillPhase = "quote" | "engineering" | "studio";

export type SkillInfo = {
  id: SkillId;
  phase: SkillPhase;
  label: string;
  shortLabel: string;
  detail: string;
  placeholder: string;
  emptyHint: string;
  /** Step number inside Workshop Engineering (1–3); undefined for Client Quote skills (Pricing / Simulation). */
  step?: number;
};

export const SKILLS: readonly SkillInfo[] = [
  {
    id: "pricing",
    phase: "quote",
    label: "Pricing",
    shortLabel: "Pricing",
    detail: "Fast quote & proforma from sizes, simulation, PDF, or 3D file.",
    placeholder: "Describe the job or attach a file, and Pricing will ask what is missing.",
    emptyHint: "Client Quote · Pricing estimates boards, fittings, labor, and builds the client quotation.",
  },
  {
    id: "simulation",
    phase: "quote",
    label: "Simulation",
    shortLabel: "Simulation",
    detail: "Generate or edit a photoreal stand render to send with the quote.",
    placeholder: "Describe the booth or stand to visualize, or ask for a change to the simulation.",
    emptyHint: "Client Quote · Simulation creates a photoreal render you can price and engineer right after.",
  },
  {
    id: "cut_list",
    phase: "engineering",
    label: "Cut List",
    shortLabel: "Cut List",
    detail: "Exact mm elements, real board cutting sheets, and updated costs.",
    placeholder: "Describe the stand or attach a technical sheet to build the workshop cut list.",
    emptyHint: "Engineering 1 · Cut List turns the approved job into exact millimeter panels and CNC board sheets.",
    step: 1,
  },
  {
    id: "assemble",
    phase: "engineering",
    label: "Assemble 3D",
    shortLabel: "Assemble 3D",
    detail: "Places all cut-list pieces into 3D (parallel fast assembly for big booths).",
    placeholder: "Ask to assemble the stand or adjust how pieces sit in 3D.",
    emptyHint: "Engineering 2 · Assemble 3D places every verified cut-list piece into the 3D stand.",
    step: 2,
  },
  {
    id: "check",
    phase: "engineering",
    label: "Production Check",
    shortLabel: "Check",
    detail: "Foreman inspects the stand, asks decisions, and unlocks PDF & DXF.",
    placeholder: "Ask the foreman to check the stand, or focus on a specific detail.",
    emptyHint: "Engineering 3 · Production Check inspects the assembled stand before Technical PDF & DXF export.",
    step: 3,
  },
  {
    id: "assistant",
    phase: "studio",
    label: "Studio Assistant",
    shortLabel: "Assistant",
    detail: "Look up clients, phone numbers, spot sizes, old chats, and past mistakes.",
    placeholder: "Ask about a client's phone or spot sizes, search old chats, or review past mistakes.",
    emptyHint: "Studio Assistant · Live access to clients, locations, contacts, old chats, quotations, and learned lessons.",
  },
] as const;

export function skillById(id: string | undefined): SkillInfo | null {
  return SKILLS.find((skill) => skill.id === id) ?? null;
}

export function isSkillId(value: unknown): value is SkillId {
  return typeof value === "string" && (SKILL_IDS as readonly string[]).includes(value);
}

/**
 * Automatic thinking effort per skill (replaces manual effort picker):
 * - Cut List & Production Check run at `high` for exact CAD reading and workshop verification.
 * - Pricing, Assemble 3D, and Simulation run at `medium` for accurate quoting, fast 3D placement, and rich render descriptions.
 * - Studio Assistant runs at `low` for instant database lookups.
 */
export function effortForSkill(skill: SkillId): Effort {
  if (skill === "cut_list" || skill === "check") return "high";
  if (skill === "assistant") return "low";
  return "medium";
}

/** Map a SkillId to the Supabase studio_chats.mode column so existing DB check constraints stay valid. */
export function storedModeForSkill(skill: SkillId): "quote" | "design" | "image" {
  if (skill === "pricing" || skill === "assistant") return "quote";
  if (skill === "simulation") return "image";
  return "design";
}

/** Choose the best starting skill when opening a saved job from Supabase. */
export function defaultSkillForJob(
  input:
    | { mode: "quote" | "design" | "image"; document: DesignDocument }
    | { mode: "quote" | "design" | "image"; hasParts: boolean; hasWalls: boolean; assembled: boolean },
): SkillId {
  const hasParts = "document" in input ? input.document.parts.length > 0 : input.hasParts;
  const hasWalls = "document" in input ? input.document.walls.some((wall) => wall.bays.length > 0) : input.hasWalls;
  const assembled = "document" in input ? Boolean(input.document.assembled) : input.assembled;
  if (hasParts) {
    if (assembled) return "check";
    return "assemble";
  }
  if (hasWalls) return "cut_list";
  if (input.mode === "image") return "simulation";
  if (input.mode === "design") return "cut_list";
  return "pricing";
}

export type NextSkillAction = {
  skill: SkillId;
  label: string;
  hint: string;
  prompt: string;
  /** Optional parallel/pre-approval alternative (e.g. Generate simulation alongside Build Cut List after Pricing). */
  secondary?: Omit<NextSkillAction, "secondary">;
};

/**
 * Suggest the natural next workshop step after a turn finishes.
 * Supports all 3 entry paths (brief/sizes only, client simulation, or technical/3D file).
 * Users can always ignore it or pick any skill directly from the composer dropdown.
 */
export function nextSkillAction(input: {
  skill: SkillId;
  hasSimulation: boolean;
  hasPricedCosts: boolean;
  partCount: number;
  assembled: boolean;
  hasReview: boolean;
  /** True when the user attached a reference image/PDF/3D file, so a new simulation is optional. */
  hasReferenceFile?: boolean;
}): NextSkillAction | null {
  if (input.skill === "simulation" && input.hasSimulation && !input.hasPricedCosts && input.partCount === 0) {
    return {
      skill: "pricing",
      label: "Price this simulation",
      hint: "Estimate boards, fittings, labor, and build the client quote",
      prompt: "Price the stand shown in the generated simulation. Ask if any key size or material is missing.",
    };
  }
  if (input.skill === "pricing" && input.hasPricedCosts && input.partCount === 0) {
    const offerSimulation = !input.hasSimulation && !input.hasReferenceFile;
    return {
      skill: "cut_list",
      label: "Client approved · Cut List",
      hint: offerSimulation
        ? "Generate a simulation photo for the client, or start workshop engineering once approved"
        : "Turn this approved quote into exact millimeter panels and CNC board sheets",
      prompt:
        "Turn this priced job into the workshop cut list with exact millimeter elements, boards, and any missing costs. Keep the confirmed details and existing costs from earlier in this chat.",
      ...(offerSimulation
        ? {
            secondary: {
              skill: "simulation" as const,
              label: "Generate simulation",
              hint: "Create a photoreal render to send with the quote",
              prompt: "Generate a photoreal exhibition-stand simulation matching the job sizes, layout, materials, and finishes priced above.",
            },
          }
        : {}),
    };
  }
  if (input.skill === "cut_list" && input.partCount > 0 && !input.assembled) {
    return {
      skill: "assemble",
      label: "Continue to Assemble 3D",
      hint: `Place all ${input.partCount} pieces into the 3D stand`,
      prompt: "Assemble the stand from the priced pieces.",
    };
  }
  if ((input.skill === "assemble" || (input.skill === "cut_list" && input.assembled)) && input.partCount > 0 && input.assembled && !input.hasReview) {
    return {
      skill: "check",
      label: "Run Production Check",
      hint: "Have the workshop foreman inspect the assembled stand before cutting",
      prompt: "Run the production check on the assembled stand and ask me about any findings to decide.",
    };
  }
  return null;
}

const COUNTER = /counter|\bbar\b|reception|desk|cashier|foot ?rail|stool/i;
const BOOTH = /booth|double.?deck|platform|stage|canopy|truss|rigging|island|space.?only|pavilion/i;

function jobHas(document: DesignDocument, jobText: string | undefined, pattern: RegExp) {
  return pattern.test(jobText ?? "") || document.parts.some((part) => pattern.test(part.name));
}

function hasBoothStructure(document: DesignDocument) {
  return document.walls.some((wall) => wall.bays.length > 0) || document.parts.some((part) => part.y + part.height > 3000);
}

/**
 * Shared ProInk workshop trade rules used by both Pricing and Cut List so both skills share
 * the exact same domain knowledge (metal backing for hooks, LED drivers, shelf bearers, plinths, foot rails, booths).
 */
export function workshopKnowledgeSection(input: { document: DesignDocument; jobText?: string }) {
  const blocks = [rulesSection(), signageSection(), plinthSection()];
  if (jobHas(input.document, input.jobText, COUNTER)) blocks.push(footRailSection());
  if (jobHas(input.document, input.jobText, BOOTH) || hasBoothStructure(input.document)) blocks.push(standStructureSection());
  return blocks.join("\n\n");
}
