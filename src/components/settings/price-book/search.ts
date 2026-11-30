import type { CatalogItem } from "@/lib/systems/catalog";
import { PIECE_MATERIALS, type PriceItem, type PricedMaterial } from "@/lib/systems/materials";
import { QUOTE_GROUP_LABEL } from "@/lib/systems/types";

export type TabId = "boards" | "items" | "system" | "rules";

/** Board families, read from the material name. The first match wins, so order matters. */
export const MATERIAL_FAMILIES = [
  { id: "mdf", label: "MDF", words: ["mdf"] },
  { id: "plywood", label: "Plywood", words: ["plywood", "ply "] },
  { id: "melamine", label: "Melamine", words: ["melamine"] },
  { id: "hardboard", label: "Hardboard", words: ["hardboard", "masonite"] },
  { id: "acrylic", label: "Acrylic", words: ["acrylic", "plexi", "perspex"] },
  { id: "pvc", label: "PVC", words: ["pvc", "forex"] },
  { id: "foam", label: "Foam board", words: ["foam"] },
  { id: "polycarbonate", label: "Polycarbonate", words: ["polycarbonate"] },
  { id: "aluminum", label: "Aluminum and composite", words: ["aluminum", "aluminium", "dibond", "alucobond", "composite"] },
  { id: "metal", label: "Metal", words: ["metal", "steel", "iron", "galvanized", "galvanised", "stainless", "inox", "brass", "copper", "zinc", "tole", "حديد", "صاج", "معدن"] },
  { id: "glass", label: "Glass and mirror", words: ["glass", "mirror"] },
] as const;

export type FamilyId = (typeof MATERIAL_FAMILIES)[number]["id"] | "other";

export const FAMILY_LABEL: Record<FamilyId, string> = {
  ...(Object.fromEntries(MATERIAL_FAMILIES.map((family) => [family.id, family.label])) as Record<(typeof MATERIAL_FAMILIES)[number]["id"], string>),
  other: "Other",
};

export function materialFamily(material: Pick<PricedMaterial, "name"> & { piece?: PricedMaterial["piece"] }): FamilyId {
  const name = ` ${material.name.toLowerCase()} `;
  const named = MATERIAL_FAMILIES.find((family) => family.words.some((word) => name.includes(word)))?.id;
  if (named) return named;
  // A custom name still belongs with the sheet it is cut as.
  if (material.piece === "metal") return "metal";
  if (material.piece === "glass") return "glass";
  return "other";
}

/** Families in display order, each with its materials. Empty families are left out. */
export function groupByFamily<T extends Pick<PricedMaterial, "name"> & { piece?: PricedMaterial["piece"] }>(materials: T[]) {
  const order: FamilyId[] = [...MATERIAL_FAMILIES.map((family) => family.id), "other"];
  return order
    .map((id) => ({ id, label: FAMILY_LABEL[id], materials: materials.filter((material) => materialFamily(material) === id) }))
    .filter((group) => group.materials.length > 0);
}

/** Lowercase words of the query. Every word has to appear somewhere for a row to match. */
export function queryWords(query: string) {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

function matchesText(text: string, query: string) {
  const words = queryWords(query);
  if (words.length === 0) return true;
  const haystack = text.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export function materialMatches(material: PricedMaterial, query: string) {
  const piece = PIECE_MATERIALS.find((option) => option.id === material.piece)?.label ?? "";
  const size = material.unit === "board" ? `${material.boardWidthMm} × ${material.boardHeightMm} ${material.boardWidthMm}x${material.boardHeightMm}` : "m2 m²";
  return matchesText(`${material.name} ${FAMILY_LABEL[materialFamily(material)]} ${piece} ${size} ${material.thicknessMm ?? ""}mm`, query);
}

export function itemMatches(item: PriceItem, query: string) {
  return matchesText(`${item.name} ${QUOTE_GROUP_LABEL[item.group]} ${item.unit}`, query);
}

export function systemMatches(item: CatalogItem, query: string) {
  return matchesText(`${item.name} ${item.sku} ${item.category} ${item.unit}`, query);
}

/** The search words found in `text`, as [start, end) ranges, merged and in order. For highlighting. */
export function matchRanges(text: string, query: string): [number, number][] {
  const lower = text.toLowerCase();
  const ranges: [number, number][] = [];
  for (const word of queryWords(query)) {
    let from = lower.indexOf(word);
    while (from !== -1) {
      ranges.push([from, from + word.length]);
      from = lower.indexOf(word, from + word.length);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}

/** A unique id for a new row, matching the ids the page already uses. */
export function newId(prefix: "custom" | "item") {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}
