import { describe, expect, it } from "vitest";
import { createEmptyDesign } from "../systems/modular/patch";
import { defaultSkillForJob, effortForSkill, nextSkillAction, storedModeForSkill, workshopKnowledgeSection } from "./skills";

describe("skills workflow", () => {
  it("guides Simulation -> Pricing -> Cut List -> Assemble 3D -> Production Check", () => {
    expect(
      nextSkillAction({
        skill: "simulation",
        hasSimulation: true,
        hasPricedCosts: false,
        partCount: 0,
        assembled: false,
        hasReview: false,
      })?.skill,
    ).toBe("pricing");

    const afterPricingNoFile = nextSkillAction({
      skill: "pricing",
      hasSimulation: false,
      hasPricedCosts: true,
      partCount: 0,
      assembled: false,
      hasReview: false,
      hasReferenceFile: false,
    });
    expect(afterPricingNoFile?.skill).toBe("cut_list");
    expect(afterPricingNoFile?.secondary?.skill).toBe("simulation");

    const afterPricingWithFile = nextSkillAction({
      skill: "pricing",
      hasSimulation: false,
      hasPricedCosts: true,
      partCount: 0,
      assembled: false,
      hasReview: false,
      hasReferenceFile: true,
    });
    expect(afterPricingWithFile?.skill).toBe("cut_list");
    expect(afterPricingWithFile?.secondary).toBeUndefined();

    expect(
      nextSkillAction({
        skill: "cut_list",
        hasSimulation: false,
        hasPricedCosts: true,
        partCount: 12,
        assembled: false,
        hasReview: false,
      })?.skill,
    ).toBe("assemble");

    expect(
      nextSkillAction({
        skill: "assemble",
        hasSimulation: false,
        hasPricedCosts: true,
        partCount: 12,
        assembled: true,
        hasReview: false,
      })?.skill,
    ).toBe("check");

    expect(
      nextSkillAction({
        skill: "check",
        hasSimulation: false,
        hasPricedCosts: true,
        partCount: 12,
        assembled: true,
        hasReview: true,
      }),
    ).toBeNull();
  });

  it("maps skills cleanly to stored DB modes and restores the right skill when reopening", () => {
    expect(storedModeForSkill("pricing")).toBe("quote");
    expect(storedModeForSkill("cut_list")).toBe("design");
    expect(storedModeForSkill("assemble")).toBe("design");
    expect(storedModeForSkill("check")).toBe("design");
    expect(storedModeForSkill("simulation")).toBe("image");

    const empty = createEmptyDesign();
    expect(defaultSkillForJob({ mode: "quote", document: empty })).toBe("pricing");
    expect(defaultSkillForJob({ mode: "image", document: empty })).toBe("simulation");
    expect(defaultSkillForJob({ mode: "design", document: empty })).toBe("cut_list");

    const withParts = {
      ...empty,
      parts: [{ id: "p1", name: "Shelf", shape: "box" as const, x: 0, y: 0, z: 0, width: 800, height: 18, depth: 300, material: "paint" as const }],
    };
    expect(defaultSkillForJob({ mode: "design", document: withParts })).toBe("assemble");
    expect(defaultSkillForJob({ mode: "design", document: { ...withParts, assembled: true } })).toBe("check");
  });

  it("loads shared workshop rules conditionally by job text", () => {
    const empty = createEmptyDesign();
    const basic = workshopKnowledgeSection({ document: empty, jobText: "small acrylic shelf display" });
    expect(basic).toContain("<rules>");
    expect(basic).not.toContain("Foot rail");

    const counter = workshopKnowledgeSection({ document: empty, jobText: "reception bar counter with foot rail" });
    expect(counter).toContain("foot rail");
  });

  it("assigns tuned automatic effort levels per skill", () => {
    expect(effortForSkill("cut_list")).toBe("high");
    expect(effortForSkill("check")).toBe("high");
    expect(effortForSkill("pricing")).toBe("medium");
    expect(effortForSkill("assemble")).toBe("medium");
    expect(effortForSkill("simulation")).toBe("medium");
    expect(effortForSkill("assistant")).toBe("low");
  });
});
