import type { DesignDocument } from "../systems/modular/schema";
import { rulesSection } from "./build-rules";
import { footRailSection, plinthSection, standStructureSection } from "./fixtures";
import { signageSection } from "./signage";

export const SKILL_IDS = ["pricing", "cut_list", "assemble", "check", "simulation"] as const;
export type SkillId = (typeof SKILL_IDS)[number];

export type SkillInfo = {
  id: SkillId;
  label: string;
  shortLabel: string;
  detail: string;
  placeholder: string;
  emptyHint: string;
  /** Pipeline step number (1–4) for the main workflow; undefined for anytime skills like Simulation. */
  step?: number;
};

export const SKILLS: readonly SkillInfo[] = [
  {
    id: "pricing",
    label: "Pricing",
    shortLabel: "Pricing",
    detail: "Fast quote & proforma — asks what is missing, no 3D drawing.",
    placeholder: "Describe the job or attach a file, and Pricing will ask what is missing.",
    emptyHint: "Step 1 · Pricing estimates boards, fittings, labor, and builds the client quotation.",
    step: 1,
  },
  {
    id: "cut_list",
    label: "Cut List",
    shortLabel: "Cut List",
    detail: "Exact mm elements, real board cutting plan, and updated costs.",
    placeholder: "Describe the stand or attach a technical sheet to build the workshop cut list.",
    emptyHint: "Step 2 · Cut List turns the job into exact millimeter pieces and real board sheets.",
    step: 2,
  },
  {
    id: "assemble",
    label: "Assemble 3D",
    shortLabel: "Assemble 3D",
    detail: "Places verified pieces into the 3D stand (batched for large booths).",
    placeholder: "Ask to assemble the stand or adjust how pieces sit in 3D.",
    emptyHint: "Step 3 · Assemble 3D places your verified cut-list pieces into the 3D model.",
    step: 3,
  },
  {
    id: "check",
    label: "Production Check",
    shortLabel: "Check",
    detail: "Foreman inspects the stand, asks decisions, and applies chosen fixes.",
    placeholder: "Ask the foreman to check the stand, or focus on a specific detail.",
    emptyHint: "Step 4 · Production Check inspects the assembled stand before Technical PDF & DXF export.",
    step: 4,
  },
  {
    id: "simulation",
    label: "Simulation",
    shortLabel: "Simulation",
    detail: "Generate or edit a photoreal stand render at any stage.",
    placeholder: "Describe the booth or stand to visualize, or ask for a change to the simulation.",
    emptyHint: "Anytime · Simulation creates a photoreal render you can price and engineer right after.",
  },
] as const;

export function skillById(id: string | undefined): SkillInfo | null {
  return SKILLS.find((skill) => skill.id === id) ?? null;
}

export function isSkillId(value: unknown): value is SkillId {
  return typeof value === "string" && (SKILL_IDS as readonly string[]).includes(value);
}

/** Map a SkillId to the Supabase studio_chats.mode column so existing DB check constraints stay valid. */
export function storedModeForSkill(skill: SkillId): "quote" | "design" | "image" {
  if (skill === "pricing") return "quote";
  if (skill === "simulation") return "image";
  return "design";
}

/** Choose the best starting skill when opening a saved job from Supabase. */
export function defaultSkillForJob(input: { mode: "quote" | "design" | "image"; document: DesignDocument }): SkillId {
  const hasParts = input.document.parts.length > 0;
  const hasWalls = input.document.walls.some((wall) => wall.bays.length > 0);
  if (hasParts) {
    if (input.document.assembled) return "check";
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
};

/**
 * Suggest the natural next workshop step after a turn finishes.
 * Users can always ignore it or pick any skill directly from the composer dropdown.
 */
export function nextSkillAction(input: {
  skill: SkillId;
  hasSimulation: boolean;
  hasPricedCosts: boolean;
  partCount: number;
  assembled: boolean;
  hasReview: boolean;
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
    return {
      skill: "cut_list",
      label: "Continue to Cut List",
      hint: "Turn this priced job into exact millimeter elements and board layouts",
      prompt:
        "Turn this priced job into the workshop cut list with exact millimeter elements, boards, and any missing costs. Keep the confirmed details and existing costs from earlier in this chat.",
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
