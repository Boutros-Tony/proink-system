import { bendProfile, partBounds, unionBounds } from "../systems/modular/geometry";
import { roundNote } from "../systems/modular/round";
import type { DesignDocument, ScenePart } from "../systems/modular/schema";

/** Assembly-only tools (used by Step 3: Assemble 3D skill). */
export const ASSEMBLE_ONLY_TOOLS = ["arrangeParts"] as const;
/** Assembly + inspect tools (kept for backward compatibility). */
export const ASSEMBLE_TOOLS = ["arrangeParts", "inspect"] as const;

/** Above this many movable pieces, feed one small batch at a time via prepareStep to prevent thinking loops. */
export const BATCHED_ASSEMBLY_THRESHOLD = 25;
/** Split any group into slices of at most this many pieces (~60–100s per batch on high effort). */
const MAX_BATCH_PIECES = 10;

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
  return `- ${part.id} · ${part.name} · ${size} · ${part.material ?? "no material"}${item}${placed}${part.locked ? " · locked, leave it" : ""}${fixed}${part.tilt ? ` · tilted ${mm(part.tilt)}°` : ""}${part.curve ? bentNote(part) : ""}${part.outline ? ` · cut to a shape on its ${part.face ?? "front"} face${part.face === "side" ? ", its left edge the front" : ""}; keep its sizes in this order so the shape stays the right way round` : ""}`;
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
  const batched = movable.length > BATCHED_ASSEMBLY_THRESHOLD;
  const batches = batched ? buildBatches(document) : [];
  return {
    movableCount: movable.length,
    groupCount: new Set(movable.map((part) => part.group ?? "")).size,
    batched,
    totalBatches: batches.length,
  };
}

/**
 * For large stands (> 25 pieces), returns the next item batch whose pieces are not yet placed,
 * or null when the stand is small (single-shot) or all batches have been placed.
 */
export function nextAssemblyBatch(
  document: DesignDocument,
  placedIds: ReadonlySet<string>,
  skipIds?: ReadonlySet<string>,
): AssemblyBatch | null {
  const movable = document.parts.filter((part) => !part.locked);
  if (movable.length <= BATCHED_ASSEMBLY_THRESHOLD) return null;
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

/** Compact bounding-box summary of already-placed item groups, plus exact placed pieces from the current group if it was split. */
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
      for (const part of group.parts) {
        lines.push(`  ${pieceLine(part, document, placedIds)}`);
      }
    }
  }
  return lines;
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

  const sharedRules = `You assemble a stand from pieces that are already cut and priced. You decide where each piece goes and which way it faces. You never add, remove, or resize a piece, and you never mention a price.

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
    return `${sharedRules}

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
    return `${sharedRules}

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

  // Small stand (≤ 25 pieces) — single-shot assembly, unchanged.
  return `${sharedRules}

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
