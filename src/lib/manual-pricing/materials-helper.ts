import type { PriceBook, PricedMaterial } from "@/lib/systems/materials";
import type { PartMaterial } from "@/lib/systems/modular/schema";

const DEFAULT_METAL_THICKNESSES = [1, 1.2, 1.5, 2, 3];

/** Match Price Book boards belonging to a main material category. */
export function boardsForMainMaterial(material: PartMaterial, book: PriceBook): PricedMaterial[] {
  const boards = book.materials.filter((mat) => mat.unit === "board" || mat.unit === "m2");
  switch (material) {
    case "paint":
    case "mdf":
      return boards.filter((mat) => mat.piece === "mdf" || mat.id.startsWith("mdf-"));
    case "laminate":
      return boards.filter((mat) => mat.piece === "laminate" || mat.id.startsWith("melamine-"));
    case "wood":
      return boards.filter((mat) => mat.piece === "wood" || mat.id.startsWith("plywood-"));
    case "glass":
      return boards.filter(
        (mat) => mat.piece === "glass" || mat.id.startsWith("acrylic-") || mat.id.startsWith("polycarbonate-"),
      );
    case "metal":
      return boards.filter((mat) => mat.piece === "metal" || mat.id.startsWith("metal-") || mat.id.startsWith("steel-"));
  }
}

/**
 * Available thicknesses (mm) directly from the live Price Book for a given material.
 * Falls back to standard sheet-metal thicknesses when no metal sheets are in the Price Book yet.
 */
export function thicknessesForMaterial(material: PartMaterial, book: PriceBook): number[] {
  const matching = boardsForMainMaterial(material, book);
  const unique = new Set<number>();
  for (const mat of matching) {
    if (typeof mat.thicknessMm === "number" && mat.thicknessMm > 0) {
      unique.add(mat.thicknessMm);
    }
  }
  if (unique.size > 0) {
    return [...unique].sort((a, b) => a - b);
  }
  if (material === "metal") return [...DEFAULT_METAL_THICKNESSES];
  return [6, 10, 12, 17, 18];
}

/** Best workshop default thickness (mm) for a given main material based on the Price Book. */
export function defaultThicknessForMaterial(material: PartMaterial, book: PriceBook): number {
  const available = thicknessesForMaterial(material, book);
  const preferred: Record<PartMaterial, number[]> = {
    paint: [17, 18, 16, 12, 10],
    mdf: [17, 18, 16, 12, 10],
    laminate: [18, 17, 16],
    wood: [18, 12, 9, 6],
    glass: [4, 3, 2, 6, 8],
    metal: [1.5, 2, 1.2, 1],
  };
  for (const candidate of preferred[material]) {
    if (available.includes(candidate)) return candidate;
  }
  return available[available.length - 1] ?? 17;
}

/**
 * Resolve a specific Price Book sheet ID when a material category has `piece: null` boards
 * (such as Acrylic/Plexi) so board nesting always finds a real sheet price.
 */
export function resolveDefaultBoardId(
  material: PartMaterial,
  thicknessMm: number,
  book: PriceBook,
): string | undefined {
  if (material === "paint" || material === "mdf" || material === "wood") {
    // Let the nesting engine choose the most economical board size for MDF / Plywood at this thickness
    return undefined;
  }
  const matching = boardsForMainMaterial(material, book).filter((mat) => mat.thicknessMm === thicknessMm);
  if (matching.length === 0) return undefined;

  if (material === "glass") {
    const clear = matching.find((mat) => mat.id.startsWith("acrylic-clear-"));
    if (clear) return clear.id;
    const opal = matching.find((mat) => mat.id.startsWith("acrylic-opal-"));
    if (opal) return opal.id;
  }
  if (material === "laminate") {
    const white = matching.find((mat) => mat.piece === "laminate");
    if (white) return white.id;
  }
  return matching[0]?.id;
}

/** Infer the PartMaterial category from any Price Book board so switching to "Other material" stays synced. */
export function partMaterialForBoard(mat: PricedMaterial): PartMaterial {
  if (mat.piece) return mat.piece;
  if (mat.id.startsWith("mdf-") || mat.id.startsWith("hardboard-")) return "mdf";
  if (mat.id.startsWith("melamine-")) return "laminate";
  if (mat.id.startsWith("plywood-")) return "wood";
  if (mat.id.startsWith("metal-") || mat.id.startsWith("steel-")) return "metal";
  return "glass";
}

/** All Price Book sheets that are NOT in the default auto-matched main groups (PVC, foam, colored melamine, colored/mirror acrylic, hardboard, etc.), plus full list for search. */
export function allPriceBookBoards(book: PriceBook): PricedMaterial[] {
  return book.materials.filter((mat) => mat.unit === "board" || mat.unit === "m2");
}
