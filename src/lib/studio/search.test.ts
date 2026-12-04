import { describe, expect, it } from "vitest";
import { foldText, formatRelativeDate, highlightSegments, shouldShowSnippet } from "./search";

describe("studio search helpers", () => {
  it("folds diacritics and case consistently", () => {
    expect(foldText("Instant Coffee Krönung 200g")).toBe("instant coffee kronung 200g");
    expect(foldText("L'Oréal")).toBe("l'oreal");
  });

  it("highlights accent-folded query matches without mutating original characters", () => {
    const segments = highlightSegments("Create a stand for Instant Coffee Krönung 200g", "kronung stand");
    expect(segments.filter((s) => s.match).map((s) => s.text)).toEqual(["stand", "Krönung"]);
    expect(segments.map((s) => s.text).join("")).toBe("Create a stand for Instant Coffee Krönung 200g");
  });

  it("merges overlapping or adjacent highlight ranges cleanly", () => {
    const segments = highlightSegments("PI117327 Exhibition booth", "PI117 117327");
    expect(segments).toEqual([
      { text: "PI117327", match: true },
      { text: " Exhibition booth", match: false },
    ]);
  });

  it("hides snippets that merely duplicate the title", () => {
    expect(shouldShowSnippet("Create a stand for Jacobs", "Create a stand for Jacobs", "jacobs")).toBe(false);
    expect(shouldShowSnippet("Create a stand for Jacobs", "…using 17mm MDF boards and acrylic header for Jacobs…", "mdf")).toBe(true);
  });

  it("formats compact relative dates accurately", () => {
    const now = Date.parse("2026-12-03T18:00:00Z");
    expect(formatRelativeDate("2026-12-03T17:59:40Z", now)).toBe("Just now");
    expect(formatRelativeDate("2026-12-03T17:45:00Z", now)).toBe("15m");
    expect(formatRelativeDate("2026-12-03T14:00:00Z", now)).toBe("4h");
    expect(formatRelativeDate("2026-12-02T14:00:00Z", now)).toBe("Yesterday");
    expect(formatRelativeDate("2026-11-30T14:00:00Z", now)).toBe("3d");
    expect(formatRelativeDate("2026-11-09T12:16:33Z", now)).toBe("9 Nov");
  });
});
