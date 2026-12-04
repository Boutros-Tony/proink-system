import { extraKey, type CostLine, type Costing } from "@/lib/systems/costing";
import type { QuoteGroup } from "@/lib/systems/types";

/**
 * Primary stand-fabrication categories shown first under "Core build".
 * Everything else (fittings, lighting, print, electrical, transport, etc.)
 * is grouped under "Other costs", both sorted by highest cost first.
 */
export const CORE_COST_GROUPS: ReadonlySet<QuoteGroup> = new Set<QuoteGroup>([
  "materials",
  "structure",
  "panels",
  "finishing",
  "labor",
]);

export type CostTierId = "core" | "other";

export type GroupedCostCategory = {
  group: QuoteGroup;
  lines: CostLine[];
  totalCents: number;
  sharePercent: number;
  allExcluded: boolean;
  missingPriceCount: number;
  estimateCount: number;
};

export type CostTierSection = {
  id: CostTierId;
  label: string;
  groups: GroupedCostCategory[];
  totalCents: number;
  sharePercent: number;
};

export type ReviewCostItem = {
  line: CostLine;
  kind: "missing" | "estimate";
};

function sortLinesByImportance(lines: CostLine[]): CostLine[] {
  return [...lines].sort((a, b) => {
    // Excluded lines go to the bottom
    if (a.excluded !== b.excluded) return a.excluded ? 1 : -1;
    // Unpriced ($0) lines go first so they are never missed
    const aMissing = a.unitCostCents === 0;
    const bMissing = b.unitCostCents === 0;
    if (aMissing !== bMissing) return aMissing ? -1 : 1;
    // Highest total cost first
    return b.totalCents - a.totalCents;
  });
}

function sortCategoriesByImportance(categories: GroupedCostCategory[]): GroupedCostCategory[] {
  return [...categories].sort((a, b) => {
    if (a.allExcluded !== b.allExcluded) return a.allExcluded ? 1 : -1;
    if (b.totalCents !== a.totalCents) return b.totalCents - a.totalCents;
    return b.missingPriceCount - a.missingPriceCount;
  });
}

/**
 * Organizes workshop cost lines into prioritized tiers (Core build → Other costs),
 * sorted by cost impact, plus a quick list of unpriced/AI-estimated lines needing review.
 */
export function organizeWorkshopCosts(
  lines: CostLine[],
  costing: Costing,
  subtotalCents: number,
): {
  tiers: CostTierSection[];
  reviewItems: ReviewCostItem[];
  allGroups: QuoteGroup[];
} {
  const extraByKey = new Map(costing.extras.map((extra) => [extraKey(extra.id), extra]));
  const buckets = new Map<QuoteGroup, CostLine[]>();
  const reviewItems: ReviewCostItem[] = [];

  for (const line of lines) {
    const bucket = buckets.get(line.group);
    if (bucket) bucket.push(line);
    else buckets.set(line.group, [line]);

    if (!line.excluded) {
      if (line.unitCostCents === 0) {
        reviewItems.push({ line, kind: "missing" });
      } else if (line.origin === "extra" && extraByKey.get(line.key)?.source === "new") {
        reviewItems.push({ line, kind: "estimate" });
      }
    }
  }

  const denominator = subtotalCents > 0 ? subtotalCents : 0;
  const toShare = (cents: number) => (denominator > 0 ? Math.round((cents / denominator) * 100) : 0);

  const coreGroups: GroupedCostCategory[] = [];
  const otherGroups: GroupedCostCategory[] = [];

  for (const [group, groupLines] of buckets.entries()) {
    const sortedLines = sortLinesByImportance(groupLines);
    const activeLines = sortedLines.filter((line) => !line.excluded);
    const totalCents = activeLines.reduce((sum, line) => sum + line.totalCents, 0);
    const missingPriceCount = activeLines.filter((line) => line.unitCostCents === 0).length;
    const estimateCount = activeLines.filter(
      (line) => line.unitCostCents > 0 && line.origin === "extra" && extraByKey.get(line.key)?.source === "new",
    ).length;

    const category: GroupedCostCategory = {
      group,
      lines: sortedLines,
      totalCents,
      sharePercent: toShare(totalCents),
      allExcluded: activeLines.length === 0,
      missingPriceCount,
      estimateCount,
    };

    if (CORE_COST_GROUPS.has(group)) coreGroups.push(category);
    else otherGroups.push(category);
  }

  const sortedCore = sortCategoriesByImportance(coreGroups);
  const sortedOther = sortCategoriesByImportance(otherGroups);

  const tiers: CostTierSection[] = [];
  if (sortedCore.length > 0) {
    const coreTotal = sortedCore.reduce((sum, cat) => sum + cat.totalCents, 0);
    tiers.push({
      id: "core",
      label: "Core build",
      groups: sortedCore,
      totalCents: coreTotal,
      sharePercent: toShare(coreTotal),
    });
  }
  if (sortedOther.length > 0) {
    const otherTotal = sortedOther.reduce((sum, cat) => sum + cat.totalCents, 0);
    tiers.push({
      id: "other",
      label: "Other costs",
      groups: sortedOther,
      totalCents: otherTotal,
      sharePercent: toShare(otherTotal),
    });
  }

  // Sort review items: missing ($0) first, then highest estimated total first
  reviewItems.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "missing" ? -1 : 1;
    return b.line.totalCents - a.line.totalCents;
  });

  const allGroups = tiers.flatMap((tier) => tier.groups.map((cat) => cat.group));

  return { tiers, reviewItems, allGroups };
}
