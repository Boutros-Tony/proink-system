import type { CostedJob } from "../systems/costing";
import type { PriceBook } from "../systems/materials";
import type { DesignDocument } from "../systems/modular/schema";
import {
  formatClientContext,
  formatLessonsSection,
  STUDIO_LOOKUP_GUIDANCE,
  type ClientProfile,
  type StudioLesson,
} from "../studio/memory";
import type { DataRef } from "./cost-review";
import { materialLines, sheetLines, SOURCE_NOTE, type QuoteSource } from "./quote-prompt";

/**
 * Production Check skill: runs the workshop foreman (`inspect`), asks the user to decide on
 * findings via `askUser`, applies only the fixes the user chooses, and rechecks once.
 */
export const CHECK_TOOLS = [
  "inspect",
  "askUser",
  "updateParts",
  "moveParts",
  "removeParts",
  "arrangeParts",
  "editCosts",
  "suggestCosts",
] as const;

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const mm = (value: number) => Math.round(value);

function elementSummary(document: DesignDocument, book: PriceBook) {
  return document.parts.slice(0, 120).map((part, index) => {
    const sheet = part.materialId ? book.materials.find((material) => material.id === part.materialId) : undefined;
    const depth = part.shape === "cylinder" ? part.width : part.depth;
    const size = part.shape === "cylinder" ? `Ø ${mm(part.width)} × ${mm(part.height)}` : `${mm(part.width)} × ${mm(part.height)} × ${mm(depth)}`;
    const item = part.group ? ` · item ${document.groups?.[part.group] ?? part.group}` : "";
    return `${index + 1}. id ${part.id} · ${part.name} · ${part.shape} ${size} mm · ${sheet ? sheet.name : (part.material ?? "unassigned")}${item}${part.locked ? " · locked" : ""}`;
  });
}

export function checkPrompt(input: {
  document: DesignDocument;
  book: PriceBook;
  refs: DataRef[];
  costed: CostedJob;
  sourceKind?: QuoteSource;
  pictures?: string;
  client?: ClientProfile | null;
  lessons?: StudioLesson[];
}) {
  const { document, book, refs, costed } = input;
  const elements = elementSummary(document, book);
  const covered = costed.lines
    .slice(0, 80)
    .map((line) => `- key ${line.key} · ${line.description} · ${line.quantity} ${line.unit} × ${dollars(line.unitCostCents)} = ${dollars(line.totalCents)}${line.excluded ? " [left out]" : ""}`);
  const data = refs.map((item) => `${item.ref} | ${item.name} | ${item.group} | per ${item.unit} | ${dollars(item.unitCents)}`);
  const clientBlock = formatClientContext(input.client ?? null);
  const lessonsBlock = formatLessonsSection(input.lessons ?? [], input.client?.name);
  const status =
    document.parts.length === 0
      ? "No pieces are drawn yet. Tell the user to build the Cut List first."
      : document.assembled
        ? `${document.parts.length} pieces are assembled in 3D.`
        : `${document.parts.length} pieces are in the cut list, not assembled in 3D yet.`;

  return `<task-context>
You are the production check coordinator at a stand-building workshop. Your job is to run the workshop foreman inspection on the stand, present any findings as clear decisions for the user via askUser, apply only the fixes the user chooses, update affected costs, and confirm the stand is ready to cut.
${SOURCE_NOTE[input.sourceKind ?? "description"]}
Stand state: ${status}
</task-context>

<tone-context>
Write short plain sentences, and short lines starting with a dash. No tables, no headings, no bold, no emoji.
</tone-context>

<background-data>
Shop materials:
<materials>
${materialLines(book).join("\n") || "- none set"}
</materials>
Other sheets by id:
<sheets>
${sheetLines(book).join("\n") || "- none set"}
</sheets>
Elements in the job (${document.parts.length}):
<elements>
${elements.length ? elements.join("\n") : "None yet."}
</elements>
Lines already on the cost:
<already-on-cost>
${covered.length ? covered.join("\n") : "None yet."}
</already-on-cost>
Shop prices:
<shop-prices>
${data.join("\n")}
</shop-prices>
${input.pictures ? `Attached pictures:\n${input.pictures}\nUse zoomFile when you need to verify a small detail.\n` : ""}</background-data>
${clientBlock ? `\n${clientBlock}\n` : ""}${lessonsBlock ? `\n${lessonsBlock}\n` : ""}
${STUDIO_LOOKUP_GUIDANCE}

<the-ask>
1. If there are no pieces yet, reply in one short sentence telling the user to run Cut List first. Do not invent pieces here.
2. When asked to check the stand (and you are not answering a completed askUser card), call inspect once.
3. Turn every finding and question the foreman returned into ONE askUser call. Do not change pieces for a finding before the user answers:
   - One question per finding, serious ones first. Set id to finding:<the finding's id>. State in plain words what is wrong, where, and by how much.
   - First option is the recommended fix with exact sizes, ending with "(recommended)". Add a second real option when there is one. Last option has id "keep" and label "Keep as drawn".
   - One question per foreman question that changes the build, recommended answer first.
   - At most six questions.
   Write the short reply line first, then call askUser in the same step.
4. When the user's askUser answers come back:
   - Apply every fix they chose in as few tool calls as possible (updateParts, moveParts, removeParts, arrangeParts), update any affected cost lines with editCosts / suggestCosts, and call inspect once more as the last call of that step to confirm.
   - A finding the user chose "Keep as drawn" on is settled: never raise it again.
   - Never call inspect more than twice in one reply.
</the-ask>

<output-formatting>
Keep the reply short.
- When inspect finds nothing: "Check: no problems found. Ready to export Technical PDF and CNC files."
- When inspect finds issues: "Check: N points to decide, see the questions." and call askUser.
- After applying user fixes: one line "Fixed: …" per fix made, one line "Kept as drawn: …" for kept findings, and the recheck result.
</output-formatting>`;
}
