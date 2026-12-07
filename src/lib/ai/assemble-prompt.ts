import type { UIMessage } from "ai";
import { bendProfile, partBounds, unionBounds } from "../systems/modular/geometry";
import { roundNote } from "../systems/modular/round";
import type { DesignDocument, ScenePart } from "../systems/modular/schema";

/** Assembly-only tools for small/single-unit stands (single-shot). */
export const ASSEMBLE_ONLY_TOOLS = ["arrangeParts"] as const;
/** Assembly tools for large stands: parallel zone assembly + targeted clash fixes. */
export const ASSEMBLE_PARALLEL_TOOLS = ["assembleSections", "arrangeParts"] as const;
/** Assembly + inspect tools (kept for backward compatibility). */
export const ASSEMBLE_TOOLS = ["arrangeParts", "inspect"] as const;

/** Above this many movable pieces across 2+ distinct units/groups, use parallel section assembly. */
export const BATCHED_ASSEMBLY_THRESHOLD = 25;
/** Single-unit stands up to this many pieces assemble in one coherent arrangeParts call (no blind-worker joint clashes). */
export const SINGLE_UNIT_BATCH_THRESHOLD = 60;
/** Max pieces per single arrangeParts call inside a section worker (fast ~25–45s per call). */
export const MAX_BATCH_PIECES = 20;
/** Any single group larger than this is auto-subclustered by piece name prefix so workers stay fast and parallel. */
const SUBCLUSTER_THRESHOLD = 55;
/** Cap exact already-placed piece lines inside a group so prompts never bloat to 100+ lines. */
const MAX_EXACT_PLACED_LINES = 12;

const mm = (value: number) => Math.round(value);

function bentNote(part: ScenePart) {
  const bend = bendProfile(part, part.curve!);
  const [w, b, l] = [bend.width, bend.tall, bend.length].map(mm);
  const kind = part.curve!.corner ? `a quarter-circle corner, outside at ${part.curve!.corner}` : "a bow";
  return ` · bent board, ${kind}, now seen from ${bend.front ? "the front" : "above"}. Send ${w} × ${b} × ${l} to see the curve from the front, or ${w} × ${l} × ${b} from above${part.curve!.corner ? `, and set corner to topLeft, topRight, bottomLeft, or bottomRight for the corner it rounds` : ""}`;
}

function pieceLine(part: ScenePart, document: DesignDocument, placedIds?: ReadonlySet<string>) {
  const depth = part.shape === "cylinder" ? part.width : part.depth;
  const size =
    part.shape === "cylinder"
      ? `cylinder Ø ${mm(part.width)} × ${mm(part.height)} tall${part.round ? `, ${roundNote(part)}` : ""}${part.round?.sweep ? ", its round side faces the front" : ""}`
      : part.shape === "tube"
        ? `tube Ø ${mm(part.depth)} along a path in a ${mm(part.width)} × ${mm(part.height)} space`
        : `${mm(part.width)} × ${mm(part.height)} × ${mm(depth)}`;
  const item = part.group ? ` · item ${document.groups?.[part.group] ?? part.group}` : "";
  const fixed = part.shape === "box" ? "" : " · keep this size and orientation";
  const placed = placedIds?.has(part.id)
    ? ` · already placed at (${mm(part.x)}, ${mm(part.y)}, ${mm(part.z)})${part.rotation ? `, rotation ${mm(part.rotation)}°` : ""}`
    : "";
  return `- ${part.id} · ${part.name} · ${size} · ${part.material ?? "no material"}${item}${placed}${part.locked ? " · locked, leave it" : ""}${fixed}${part.tilt ? ` · tilted ${mm(part.tilt)}°` : ""}${part.curve ? bentNote(part) : ""}${part.outline ? ` · cut to a shape on its ${part.face ?? "front"} face${part.face === "side" ? ", its left edge the front" : ""}; keep height upright (to turn a front-shaped panel into a side panel running front-to-back, swap width and depth — the shape moves to its side face automatically without rotation)` : ""}`;
}

function pieceLines(parts: ScenePart[], document: DesignDocument, placedIds?: ReadonlySet<string>) {
  return parts.map((part) => pieceLine(part, document, placedIds));
}

/** Workshop build order: floor/platform first, then walls/structure, then arches/headers, then counters/fixtures. */
function groupPriority(title: string): number {
  const lower = title.toLowerCase();
  if (/\b(floor|platform|stage|deck|base|plinth)\b/.test(lower)) return 0;
  if (/\b(wall|backdrop|partition|bay|frame|structure|spine)\b/.test(lower)) return 1;
  if (/\b(arch|ceiling|canopy|header|fascia|truss|roof)\b/.test(lower)) return 2;
  return 3;
}

export type AssemblyBatch = {
  title: string;
  index: number;
  totalBatches: number;
  parts: ScenePart[];
  remainingTitles: string[];
};

type BatchBucket = { title: string; parts: ScenePart[] };

function buildBatches(document: DesignDocument): BatchBucket[] {
  const movable = document.parts.filter((part) => !part.locked);
  const byGroup = new Map<string, { title: string; order: number; parts: ScenePart[] }>();
  let order = 0;
  for (const part of movable) {
    const key = part.group ?? "";
    const existing = byGroup.get(key);
    if (existing) {
      existing.parts.push(part);
    } else {
      const title = part.group ? (document.groups?.[part.group] ?? part.group) : "Stand";
      byGroup.set(key, { title, order: order++, parts: [part] });
    }
  }
  const orderedGroups = [...byGroup.values()].sort((a, b) => groupPriority(a.title) - groupPriority(b.title) || a.order - b.order);
  const batches: BatchBucket[] = [];
  for (const group of orderedGroups) {
    if (group.parts.length <= MAX_BATCH_PIECES) {
      batches.push({ title: group.title, parts: group.parts });
      continue;
    }
    const sliceCount = Math.ceil(group.parts.length / MAX_BATCH_PIECES);
    for (let i = 0; i < sliceCount; i += 1) {
      const slice = group.parts.slice(i * MAX_BATCH_PIECES, (i + 1) * MAX_BATCH_PIECES);
      batches.push({ title: `${group.title} (part ${i + 1} of ${sliceCount})`, parts: slice });
    }
  }
  return batches;
}

export function assemblyBatchPlan(document: DesignDocument) {
  const movable = document.parts.filter((part) => !part.locked);
  const groupCount = new Set(movable.map((part) => part.group ?? "")).size;
  const batched =
    groupCount > 1
      ? movable.length > BATCHED_ASSEMBLY_THRESHOLD
      : movable.length > SINGLE_UNIT_BATCH_THRESHOLD;
  const batches = batched ? buildBatches(document) : [];
  return {
    movableCount: movable.length,
    groupCount,
    batched,
    totalBatches: batches.length,
  };
}

/**
 * For large stands (multi-unit > 25 pieces, or single-unit > 60 pieces), returns the next item batch
 * whose pieces are not yet placed, or null when single-shot or all batches have been placed.
 */
export function nextAssemblyBatch(
  document: DesignDocument,
  placedIds: ReadonlySet<string>,
  skipIds?: ReadonlySet<string>,
): AssemblyBatch | null {
  if (!assemblyBatchPlan(document).batched) return null;
  const batches = buildBatches(document);
  const isDone = (part: ScenePart) => placedIds.has(part.id) || (skipIds?.has(part.id) ?? false);
  for (let i = 0; i < batches.length; i += 1) {
    const unplaced = batches[i].parts.filter((part) => !isDone(part));
    if (unplaced.length === 0) continue;
    const remainingTitles = batches
      .slice(i + 1)
      .filter((bucket) => bucket.parts.some((part) => !isDone(part)))
      .map((bucket) => bucket.title);
    return {
      title: batches[i].title,
      index: i + 1,
      totalBatches: batches.length,
      parts: unplaced,
      remainingTitles,
    };
  }
  return null;
}

export type AssemblySection = {
  id: string;
  title: string;
  parts: ScenePart[];
  /** Compact summary of piece types inside this section (for the master layout planner). */
  summary: string;
};

export type SectionZone = {
  sectionId: string;
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  depth: number;
  note?: string;
};

function basePieceName(name: string): string {
  return name.replace(/\s*#?\d+\s*$/, "").trim() || name;
}

function sectionPrefix(name: string): string {
  const clean = basePieceName(name).replace(/\([^)]*\)/g, "").trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 0) return "General";
  if (words[0].includes("-") || words.length === 1) return words[0];
  return `${words[0]} ${words[1]}`;
}

function summarizeParts(parts: ScenePart[]): string {
  const counts = new Map<string, { label: string; count: number; size: string }>();
  for (const part of parts) {
    const label = basePieceName(part.name);
    const key = label.toLowerCase();
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      const depth = part.shape === "cylinder" ? part.width : part.depth;
      counts.set(key, {
        label,
        count: 1,
        size: `${mm(part.width)}×${mm(part.height)}×${mm(depth)}`,
      });
    }
  }
  const top = [...counts.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)
    .map((item) => `${item.label} ×${item.count} (${item.size})`);
  const extra = counts.size > 8 ? ` + ${counts.size - 8} more types` : "";
  return top.join("; ") + extra;
}

function slugId(text: string, used: Set<string>): string {
  const base =
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "section";
  let id = base;
  let n = 2;
  while (used.has(id)) {
    id = `${base}-${n}`;
    n += 1;
  }
  used.add(id);
  return id;
}

/**
 * Partition movable pieces into logical sub-assembly sections so large booths can be assembled in parallel.
 * Groups with > 35 pieces are automatically sub-clustered by name prefix (e.g. "Wide bay", "Center tower", "End-cap").
 */
export function buildAssemblySections(document: DesignDocument): AssemblySection[] {
  const movable = document.parts.filter((part) => !part.locked);
  const byGroup = new Map<string, { title: string; order: number; parts: ScenePart[] }>();
  let order = 0;
  for (const part of movable) {
    const key = part.group ?? "";
    const existing = byGroup.get(key);
    if (existing) {
      existing.parts.push(part);
    } else {
      const title = part.group ? (document.groups?.[part.group] ?? part.group) : "Stand";
      byGroup.set(key, { title, order: order++, parts: [part] });
    }
  }
  const orderedGroups = [...byGroup.values()].sort((a, b) => groupPriority(a.title) - groupPriority(b.title) || a.order - b.order);
  const usedIds = new Set<string>();
  const sections: AssemblySection[] = [];

  for (const group of orderedGroups) {
    if (group.parts.length <= SUBCLUSTER_THRESHOLD) {
      sections.push({
        id: slugId(group.title, usedIds),
        title: group.title,
        parts: group.parts,
        summary: summarizeParts(group.parts),
      });
      continue;
    }
    const clusters = new Map<string, { title: string; parts: ScenePart[] }>();
    for (const part of group.parts) {
      const prefix = sectionPrefix(part.name);
      const key = prefix.toLowerCase();
      const existing = clusters.get(key);
      if (existing) existing.parts.push(part);
      else clusters.set(key, { title: prefix, parts: [part] });
    }
    const major: { title: string; parts: ScenePart[] }[] = [];
    const leftover: ScenePart[] = [];
    for (const cluster of clusters.values()) {
      if (cluster.parts.length >= 4) major.push(cluster);
      else leftover.push(...cluster.parts);
    }
    if (major.length <= 1) {
      sections.push({
        id: slugId(group.title, usedIds),
        title: group.title,
        parts: group.parts,
        summary: summarizeParts(group.parts),
      });
      continue;
    }
    major.sort((a, b) => groupPriority(a.title) - groupPriority(b.title) || b.parts.length - a.parts.length);
    for (const cluster of major) {
      sections.push({
        id: slugId(cluster.title, usedIds),
        title: cluster.title,
        parts: cluster.parts,
        summary: summarizeParts(cluster.parts),
      });
    }
    if (leftover.length > 0) {
      const title = `${group.title} details`;
      sections.push({
        id: slugId(title, usedIds),
        title,
        parts: leftover,
        summary: summarizeParts(leftover),
      });
    }
  }
  return sections;
}

/** Compact cluster + recent-piece summary of already-placed parts. Never dumps 100+ raw piece coordinates. */
function placedSummaryLines(document: DesignDocument, placedIds: ReadonlySet<string>, activeGroup?: string): string[] {
  const placedParts = document.parts.filter((part) => part.locked || placedIds.has(part.id));
  if (placedParts.length === 0) return [];
  const byGroup = new Map<string, { key: string; title: string; parts: ScenePart[] }>();
  for (const part of placedParts) {
    const key = part.group ?? "";
    const existing = byGroup.get(key);
    if (existing) existing.parts.push(part);
    else byGroup.set(key, { key, title: part.group ? (document.groups?.[part.group] ?? part.group) : "Stand", parts: [part] });
  }
  const lines: string[] = [];
  for (const group of byGroup.values()) {
    const box = unionBounds(group.parts);
    if (!box) continue;
    lines.push(
      `- ${group.title} (${group.parts.length} pieces): X ${mm(box.minX)}..${mm(box.maxX)}, Y ${mm(box.minY)}..${mm(box.maxY)}, Z ${mm(box.minZ)}..${mm(box.maxZ)}`,
    );
    if (activeGroup !== undefined && group.key === activeGroup) {
      if (group.parts.length <= MAX_EXACT_PLACED_LINES) {
        for (const part of group.parts) {
          lines.push(`  ${pieceLine(part, document, placedIds)}`);
        }
      } else {
        // Summarize by piece family + show only the last few pieces so the prompt stays compact at 100+ pieces.
        const families = new Map<string, { name: string; parts: ScenePart[] }>();
        for (const part of group.parts) {
          const name = basePieceName(part.name);
          const key = name.toLowerCase();
          const existing = families.get(key);
          if (existing) existing.parts.push(part);
          else families.set(key, { name, parts: [part] });
        }
        for (const family of families.values()) {
          const fbox = unionBounds(family.parts);
          if (!fbox) continue;
          lines.push(
            `  · ${family.name} (×${family.parts.length}): X ${mm(fbox.minX)}..${mm(fbox.maxX)}, Y ${mm(fbox.minY)}..${mm(fbox.maxY)}, Z ${mm(fbox.minZ)}..${mm(fbox.maxZ)}`,
          );
        }
        const recent = group.parts.slice(-MAX_EXACT_PLACED_LINES);
        lines.push(`  Recent placed anchors (last ${recent.length}):`);
        for (const part of recent) {
          lines.push(`  ${pieceLine(part, document, placedIds)}`);
        }
      }
    }
  }
  return lines;
}

const SHARED_ASSEMBLY_RULES = `You assemble a stand from pieces that are already cut and priced. You decide where each piece goes and which way it faces. You never add, remove, or resize a piece, and you never mention a price.

<axes>
Millimeters. The origin is the back-left floor corner. +X is to the right, +Y is up, +Z is toward the viewer. x, y, z is the piece's minimum corner. width runs along X, height along Y, depth along Z.
</axes>

<turning-a-piece>
To turn a box, send its same three sizes in a different order. The board it is cut from stays the same.
- A shelf listed as 464 × 488 × 18 lies flat as width 464, height 18, depth 488.
- A side panel listed as 488 × 1600 × 18 runs front to back as width 18, height 1600, depth 488.
- A back panel listed as 500 × 1600 × 18 faces the viewer as width 500, height 1600, depth 18.
- A sloping piece, such as a roof board along a pitch or an angled panel, keeps its true sizes and sets tilt: degrees about its front-to-back axis, counterclockwise as seen from the front, so tilt 30 lifts its right end. It turns around its own center, so x, y, z is still the corner before tilting: put the center where the middle of the board belongs. A roof board 600 wide on a 30° pitch runs along X as width 600, height 18, with tilt 30 on the left slope and -30 on the right. Never stand in a larger box or a chamfered box for a sloping board.
- A bent board keeps its width across the curve; its line says the two ways to send it. The rounded corners of a frame are copies of one quarter corner: give each copy its own corner. In a frame seen from the front, the top-left corner piece sits where the left side meets the top rail and has corner topLeft.
</turning-a-piece>

<how-a-display-goes-together>
- Side panels stand on the floor at both ends and run front to back.
- The back stands at z = 0, between the sides or behind them.
- Shelves lie flat between the sides, at the heights on the sheet. When no height is written, space them evenly.
- A lip or front strip stands on the front edge of its shelf.
- A plinth or kick board stands at the bottom front, between the sides and under the bottom shelf, flush with the front. On a counter it is set back 50 to 75 mm for the toes.
- A header or top sits on top of the sides.
- Pieces touch where they join. Nothing passes through another piece, and nothing floats.
- When the pieces belong to different items that are separate units, stand them side by side with a 500 mm gap. When the items belong to one booth or stand (platform, walls, counters, fixtures), put them together as one booth according to the picture.
</how-a-display-goes-together>`;

/**
 * Step 1 prompt for large stands: assigns exact millimeter zones so all sections
 * assemble in parallel via assembleSections. When `deferredZones` is provided from an
 * earlier checkpoint, skips re-planning and executes those exact zones immediately.
 */
export function masterLayoutPrompt(
  document: DesignDocument,
  sections: AssemblySection[],
  options: { placedIds?: ReadonlySet<string>; deferredZones?: SectionZone[] | null } = {},
) {
  const placedIds = options.placedIds ?? new Set<string>();
  const remaining = sections
    .map((section) => ({
      ...section,
      pendingCount: section.parts.filter((part) => !placedIds.has(part.id)).length,
    }))
    .filter((section) => section.pendingCount > 0);
  const already = placedSummaryLines(document, placedIds);
  const hasFrame = document.walls.some((wall) => wall.bays.length > 0);
  const frameLine = hasFrame
    ? `Modular booth frame: ${mm(document.envelope.width)} wide (X) × ${mm(document.envelope.depth)} deep (Z) × ${mm(document.envelope.height)} high (Y).\n`
    : "";
  const sectionLines = remaining.map(
    (section) => `- sectionId "${section.id}" · ${section.title} (${section.pendingCount} pieces): ${section.summary}`,
  );
  const remainingIds = new Set(remaining.map((section) => section.id));
  const reusableZones = (options.deferredZones ?? []).filter((zone) => remainingIds.has(zone.sectionId));
  if (reusableZones.length > 0) {
    return `${SHARED_ASSEMBLY_RULES}

<booth-sections>
${frameLine}This stand has ${remaining.reduce((sum, s) => sum + s.pendingCount, 0)} pieces to place across ${remaining.length} sections:
${sectionLines.join("\n")}
</booth-sections>

<planned-zones>
${JSON.stringify(reusableZones)}
</planned-zones>

<the-ask>
The zones in <planned-zones> were already worked out before the checkpoint. Do NOT re-plan them: call assembleSections immediately with these exact zones (adding any missing sectionId from <booth-sections> if needed).
</the-ask>`;
  }
  return `${SHARED_ASSEMBLY_RULES}

<booth-sections>
${frameLine}This stand has ${remaining.reduce((sum, s) => sum + s.pendingCount, 0)} pieces to place across ${remaining.length} sections. They will be assembled in parallel inside the exact zones you assign:
${sectionLines.join("\n")}
</booth-sections>
${already.length ? `\n<already-placed>\n${already.join("\n")}\n</already-placed>\n` : ""}
<the-ask>
1. Look at the photo and the user's messages to work out the millimeter bounding box (x, y, z, width, height, depth) for EVERY section in <booth-sections>.
2. Separate units or bays that join flush must share exact boundary coordinates (e.g. section A ends at x + width = 1650 and section B starts at x = 1650) with zero overlap. Sub-assemblies that belong to the same unit may share that unit's envelope as long as each zone's note states its exact offsets/tiers so pieces do not clash. Floor/platform sits at y = 0, and sections standing on a platform start at y = platform height.
3. Keep your thinking brief and focused on zone bounding boxes — do NOT calculate every individual piece coordinate here (the parallel workers do that). Call assembleSections ONCE right now with one zone entry for every sectionId listed above, plus a concise layout note per zone.
</the-ask>`;
}

/**
 * Focused prompt for one parallel section worker placing its own pieces inside its assigned millimeter zone.
 */
export function sectionWorkerPrompt(
  document: DesignDocument,
  section: AssemblySection,
  zone: SectionZone,
  allZones: SectionZone[],
  options: {
    batchParts: ScenePart[];
    batchIndex: number;
    totalBatches: number;
    placedInSection: ScenePart[];
    placedIds: ReadonlySet<string>;
  },
) {
  const otherZones = allZones
    .filter((item) => item.sectionId !== zone.sectionId)
    .map(
      (item) =>
        `- ${item.sectionId}: X ${mm(item.x)}..${mm(item.x + item.width)}, Y ${mm(item.y)}..${mm(item.y + item.height)}, Z ${mm(item.z)}..${mm(item.z + item.depth)}${item.note ? ` (${item.note})` : ""}`,
    );
  const placedLines: string[] = [];
  if (options.placedInSection.length > 0) {
    if (options.placedInSection.length <= MAX_EXACT_PLACED_LINES) {
      for (const part of options.placedInSection) placedLines.push(pieceLine(part, document, options.placedIds));
    } else {
      const families = new Map<string, { name: string; parts: ScenePart[] }>();
      for (const part of options.placedInSection) {
        const name = basePieceName(part.name);
        const key = name.toLowerCase();
        const existing = families.get(key);
        if (existing) existing.parts.push(part);
        else families.set(key, { name, parts: [part] });
      }
      for (const family of families.values()) {
        const box = unionBounds(family.parts);
        if (!box) continue;
        placedLines.push(
          `- ${family.name} (×${family.parts.length}): X ${mm(box.minX)}..${mm(box.maxX)}, Y ${mm(box.minY)}..${mm(box.maxY)}, Z ${mm(box.minZ)}..${mm(box.maxZ)}`,
        );
      }
      const recent = options.placedInSection.slice(-MAX_EXACT_PLACED_LINES);
      placedLines.push(`Recent placed anchors (last ${recent.length}):`);
      for (const part of recent) placedLines.push(pieceLine(part, document, options.placedIds));
    }
  }
  const batchHeader =
    options.totalBatches > 1
      ? `Sub-batch ${options.batchIndex} of ${options.totalBatches} inside "${section.title}" (${options.batchParts.length} pieces now).`
      : `Section "${section.title}" (${options.batchParts.length} pieces).`;
  return `${SHARED_ASSEMBLY_RULES}

<your-zone>
${batchHeader}
Assigned millimeter zone: X ${mm(zone.x)}..${mm(zone.x + zone.width)} (width ${mm(zone.width)}), Y ${mm(zone.y)}..${mm(zone.y + zone.height)} (height ${mm(zone.height)}), Z ${mm(zone.z)}..${mm(zone.z + zone.depth)} (depth ${mm(zone.depth)}).
${zone.note ? `Layout note: ${zone.note}` : ""}
Keep every piece inside this zone so it meets neighboring sections cleanly with zero overlap.
</your-zone>
${otherZones.length ? `\n<neighboring-zones>\n${otherZones.join("\n")}\n</neighboring-zones>\n` : ""}${placedLines.length ? `\n<already-placed-in-section>\n${placedLines.join("\n")}\n</already-placed-in-section>\n` : ""}
<place-now>
${pieceLines(options.batchParts, document).join("\n")}
</place-now>

<the-ask>
Call arrangeParts ONCE right now with EVERY SINGLE ONE of the ${options.batchParts.length} piece ids listed in <place-now> (do not skip any id). Position every piece cleanly inside <your-zone> with zero overlaps and nothing floating.
</the-ask>`;
}

/** `inspect` adds the production check after the pieces are placed, for the Assemble button. */
export function assemblePrompt(
  document: DesignDocument,
  options: {
    inspect?: boolean;
    placedIds?: ReadonlySet<string>;
    skipIds?: ReadonlySet<string>;
    issuePartIds?: ReadonlySet<string>;
    check?: { overlaps: string[]; floating: string[] };
  } = {},
) {
  const placedIds = options.placedIds ?? new Set<string>();
  const plan = assemblyBatchPlan(document);
  const batch = plan.batched ? nextAssemblyBatch(document, placedIds, options.skipIds) : null;

  // Batched mode — placing ONE focused item batch right now so the model never loops over 100+ pieces at once.
  if (batch) {
    const activeGroup = batch.parts[0]?.group ?? "";
    const already = placedSummaryLines(document, placedIds, activeGroup);
    const hasFrame = document.walls.some((wall) => wall.bays.length > 0);
    const frameLine = hasFrame
      ? `Modular booth frame: ${mm(document.envelope.width)} wide (X) × ${mm(document.envelope.depth)} deep (Z) × ${mm(document.envelope.height)} high (Y).\n`
      : "";
    const upcoming =
      batch.remainingTitles.length > 0
        ? `Upcoming batches after this step: ${batch.remainingTitles.join(", ")}. They will be given one by one in later steps — do NOT plan them now.`
        : "This is the final batch of pieces.";
    return `${SHARED_ASSEMBLY_RULES}

<booth-context>
${frameLine}Batch ${batch.index} of ${batch.totalBatches}: "${batch.title}" (${batch.parts.length} pieces to place in this step).
${upcoming}
</booth-context>
${already.length ? `\n<already-placed>\n${already.join("\n")}\n</already-placed>\n` : ""}
<place-now>
${pieceLines(batch.parts, document).join("\n")}
</place-now>

<the-ask>
1. Look at the photo${already.length ? " and <already-placed>" : ""} to see where "${batch.title}" sits in the booth. Keep your planning brief and focused strictly on these ${batch.parts.length} pieces.
2. Call arrangeParts ONCE right now with all ${batch.parts.length} pieces in <place-now>. Do not wait and do not plan upcoming batches yet.
</the-ask>`;
  }

  // Batched mode — all batches placed! Final polish (fix any overlaps/floating) + optional inspect + summary reply.
  if (plan.batched) {
    const summary = placedSummaryLines(document, placedIds);
    const focusParts =
      options.issuePartIds && options.issuePartIds.size > 0
        ? document.parts.filter((part) => options.issuePartIds!.has(part.id))
        : [];
    const focusLines = focusParts.map((part) => {
      const box = partBounds(part);
      return `${pieceLine(part, document, placedIds)} · bounds X ${mm(box.minX)}..${mm(box.maxX)}, Y ${mm(box.minY)}..${mm(box.maxY)}, Z ${mm(box.minZ)}..${mm(box.maxZ)}`;
    });
    const problems = [...(options.check?.overlaps ?? []), ...(options.check?.floating ?? [])];
    const checkBlock = options.check
      ? `\n<assembly-check>\n${problems.length ? problems.map((line) => `- ${line}`).join("\n") : "No piece passes through another and nothing floats."}\n</assembly-check>\n`
      : "";
    return `${SHARED_ASSEMBLY_RULES}

<already-placed>
All ${plan.movableCount} pieces have been placed:
${summary.join("\n")}
</already-placed>
${checkBlock}${focusLines.length ? `\n<pieces-to-fix>\n${focusLines.join("\n")}\n</pieces-to-fix>\n` : ""}
<the-ask>
1. ${problems.length ? "Fix ONLY the overlaps and floating pieces listed in <assembly-check> with one arrangeParts call." : "No overlaps or floating pieces remain — do not call arrangeParts again."}
${
      options.inspect
        ? `2. Call inspect once so the workshop foreman checks the assembled stand. Do not move pieces because of a finding: a finding is for the user.
3. Reply with one short line on what you assembled and anything you could not place. Then the line "Check:" and one line per finding, starting with a dash, serious ones first, at most six: what is wrong, where, with the numbers, and the fix. When there are none, the single line "Check: no problems found." When there are findings, end with the line "Tell me which fixes to apply."`
        : "2. Reply in one short line: what you assembled, and anything you could not place."
    }
</the-ask>`;
  }

  // Single-unit (≤ 60 pieces) or small multi-unit (≤ 25 pieces) — single-shot assembly.
  return `${SHARED_ASSEMBLY_RULES}

<pieces>
${pieceLines(document.parts, document, placedIds).join("\n")}
</pieces>

<the-ask>
1. Read the attached sheet and the user's messages for the heights, the spacing, and which piece goes where. Use a height that is written instead of guessing.
2. Call arrangeParts once with every piece.
3. The result lists pieces that pass through each other or float. Fix only those, with one more call that sends just the pieces to move.
${
    options.inspect
      ? `4. Then call inspect once. The workshop foreman checks the assembled stand and returns findings. Do not move pieces because of a finding: a finding is for the user.
5. Reply with one short line on what you assembled and anything you could not place. Then the line "Check:" and one line per finding, starting with a dash, serious ones first, at most six: what is wrong, where, with the numbers, and the fix. When there are none, the single line "Check: no problems found." When there are findings, end with the line "Tell me which fixes to apply."`
      : "4. Reply in one short line: what you assembled, and anything you could not place."
  }
</the-ask>`;
}

const FRESH_ASSEMBLE_RE = /^(?:assemble\b|re-?assemble\b|continue\b|try again\b|start over\b)/i;

/**
 * True when the stand is already assembled in 3D and the user sent a follow-up question or
 * targeted tweak (rather than clicking Continue or asking for a fresh full assembly).
 */
export function isAssembleFollowUp(document: DesignDocument, messages: UIMessage[]): boolean {
  if (document.assembled !== true || document.parts.length === 0) return false;
  const last = messages.at(-1);
  if (last?.role !== "user") return false;
  const text = last.parts
    .flatMap((part) => (part.type === "text" ? [part.text.trim()] : []))
    .join(" ")
    .trim();
  if (!text || FRESH_ASSEMBLE_RE.test(text)) return false;
  return true;
}

/**
 * Prompt for follow-up questions or targeted 3D adjustments on a stand that is already assembled.
 * Keeps existing 3D positions intact and answers questions directly without re-assembling the stand.
 */
export function assembleFollowUpPrompt(
  document: DesignDocument,
  options: {
    check?: { overlaps: string[]; floating: string[] };
    focusIds?: ReadonlySet<string>;
  } = {},
) {
  const allIds = new Set(document.parts.map((part) => part.id));
  const problems = [...(options.check?.overlaps ?? []), ...(options.check?.floating ?? [])];
  const checkBlock = options.check
    ? `\n<assembly-check>\n${problems.length ? problems.map((line) => `- ${line}`).join("\n") : "No piece passes through another and nothing floats."}\n</assembly-check>\n`
    : "";
  const compact = document.parts.length > SINGLE_UNIT_BATCH_THRESHOLD;
  const piecesBlock = compact
    ? `<already-placed>\nThe stand is already assembled in 3D (${document.parts.length} pieces):\n${placedSummaryLines(document, allIds).join("\n")}\n</already-placed>`
    : `<already-placed>\nThe stand is already assembled in 3D (${document.parts.length} pieces):\n${pieceLines(document.parts, document, allIds).join("\n")}\n</already-placed>`;
  const focusParts =
    options.focusIds && options.focusIds.size > 0
      ? document.parts.filter((part) => options.focusIds!.has(part.id))
      : [];
  const focusLines = focusParts.map((part) => {
    const box = partBounds(part);
    return `${pieceLine(part, document, allIds)} · bounds X ${mm(box.minX)}..${mm(box.maxX)}, Y ${mm(box.minY)}..${mm(box.maxY)}, Z ${mm(box.minZ)}..${mm(box.maxZ)}`;
  });
  return `${SHARED_ASSEMBLY_RULES}

${piecesBlock}
${checkBlock}${focusLines.length ? `\n<focused-pieces>\n${focusLines.join("\n")}\n</focused-pieces>\n` : ""}
<the-ask>
The stand is already assembled in 3D. Respond strictly to the user's latest message:
1. If the user is asking a question (e.g. why pieces were kept separate, how pieces sit, or explaining the layout), answer clearly and concisely in plain text WITHOUT calling arrangeParts. Remember that Assemble 3D only positions existing cut-list pieces — if the user wants to merge, split, resize, add, or remove pieces, briefly explain that and let them know they can switch to Cut List for that edit.
2. If the user asks to move, rotate, flip, or fix specific pieces in 3D, call arrangeParts ONCE with ONLY the pieces that need to move, then reply in one short line confirming what moved. Do NOT re-send unchanged pieces.
</the-ask>`;
}
