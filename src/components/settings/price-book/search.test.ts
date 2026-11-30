import { describe, expect, it } from "vitest";
import { groupByFamily, materialFamily } from "./search";

describe("material families", () => {
  it("puts steel, iron, galvanized, and Arabic sheet names under Metal", () => {
    for (const name of ["Steel sheet 1.5mm", "Metal 2mm", "Galvanized iron", "Stainless", "Tole 1 mm", "حديد", "صاج 1 مم", "معدن"]) {
      expect(materialFamily({ name })).toBe("metal");
    }
  });

  it("keeps aluminum and dibond out of Metal", () => {
    expect(materialFamily({ name: "Aluminum sheet 2mm" })).toBe("aluminum");
    expect(materialFamily({ name: "Dibond 3 mm" })).toBe("aluminum");
  });

  it("falls back to the piece when the name matches no family", () => {
    expect(materialFamily({ name: "Shop special", piece: "metal" })).toBe("metal");
    expect(materialFamily({ name: "Shop special", piece: "glass" })).toBe("glass");
    expect(materialFamily({ name: "Shop special" })).toBe("other");
  });

  it("groups sheets by family", () => {
    const groups = groupByFamily([
      { name: "Aluminum sheet 2mm", piece: null },
      { name: "Steel sheet 1.5mm", piece: "metal" },
      { name: "Shop special", piece: "metal" },
      { name: "Widget" },
    ]);
    expect(groups.map((group) => group.id)).toEqual(["aluminum", "metal", "other"]);
    expect(groups.find((group) => group.id === "metal")?.materials).toHaveLength(2);
  });
});
