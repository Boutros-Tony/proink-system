/**
 * Structured parser for assistant chat replies.
 *
 * Turns ProInk's concise estimator/engineering replies (Priced lists, board/finish
 * breakdowns, Other costs, Estimated, Assumed, Past jobs, Markdown tables, and
 * key-value lists) into typed blocks so the UI can render clean tables and clear
 * visual hierarchy without altering the underlying message text or AI prompts.
 */

export type PricedListItem = {
  title: string;
  size: string | null;
  detail: string | null;
};

export type CostRow = {
  material: string;
  spec: string | null;
  qty: string | null;
  usage: string | null;
  cost: string;
  kind: "board" | "finish";
};

export type OtherCostsSummary = {
  amount: string;
  details: string | null;
};

export type EstimatedItem = {
  label: string;
  price: string | null;
};

export type PastJobItem = {
  code: string;
  amount: string | null;
  name: string | null;
};

export type TableAlignment = "left" | "center" | "right";

export type ReplyBlock =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "priced-list"; title: string; items: PricedListItem[] }
  | { kind: "cost-table"; rows: CostRow[]; otherCosts?: OtherCostsSummary; total?: string }
  | { kind: "other-costs"; summary: OtherCostsSummary }
  | { kind: "estimated"; items: EstimatedItem[] }
  | { kind: "assumed"; items: string[] }
  | { kind: "past-jobs"; raw: string; items: PastJobItem[] }
  | { kind: "kv-table"; rows: Array<{ label: string; value: string }> }
  | { kind: "table"; headers: string[]; alignments: TableAlignment[]; rows: string[][] }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "paragraph"; text: string };

const PRICED_HEADER_RE = /^(Priced|From the sheet)\s*:$/i;
const BOARD_COST_RE =
  /^(.+?):\s+(\d+(?:\.\d+)?\s*(?:boards?|sheets?|m²|m2|pcs?|pieces?))\s+at\s+(\$[\d,]+(?:\.\d{2})?)(?:\s*\(([^)]+)\))?\.?$/i;
const FINISH_COST_RE = /^(.+?):\s+(\$[\d,]+(?:\.\d{2})?)\.?$/;
const OTHER_COSTS_RE = /^Other costs\s*:\s*(\$[\d,]+(?:\.\d{2})?)(?:\s*\(([^)]+)\))?\.?$/i;
const TOTAL_COST_RE = /^Total\s*:\s*(\$[\d,]+(?:\.\d{2})?)\.?$/i;
const ESTIMATED_RE = /^Estimated\s*:\s*(.+)$/i;
const ASSUMED_RE = /^Assumed\s*:\s*(.+)$/i;
const PAST_JOBS_RE = /^Past jobs\s*:\s*(.+)$/i;
const LEADING_DIM_RE =
  /^(\d+(?:\.\d+)?(?:\s*[×xX]\s*\d+(?:\.\d+)?){1,2}\s*(?:mm|cm|m)\b(?:\s+overall)?)/i;
const RESERVED_FINISH_LABELS = /^(other costs|total|estimated|assumed|past jobs|subtotal|grand total|client price|margin)$/i;

/** Splits text on a delimiter only when outside parentheses/brackets (preserving thousands commas like $1,420). */
export function splitTopLevel(text: string, delimiter = ","): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "(" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    else if (ch === delimiter && depth === 0) {
      // Do not split on numeric thousands separators such as $1,420 or 1,250.00
      if (delimiter === "," && i > 0 && /\d/.test(text[i - 1]) && /^\d{3}(?!\d)/.test(text.slice(i + 1))) {
        continue;
      }
      const chunk = text.slice(start, i).trim();
      if (chunk) parts.push(chunk);
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

/** Finds the index of the first delimiter outside parentheses/brackets, or -1. */
function firstTopLevelIndex(text: string, delimiter: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "(" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    else if (ch === delimiter && depth === 0) return i;
  }
  return -1;
}

function stripBullet(line: string): { isBullet: boolean; text: string } {
  const bullet = /^\s*[-*•]\s+(.+)$/.exec(line);
  if (bullet) return { isBullet: true, text: bullet[1].trim() };
  return { isBullet: false, text: line.trim() };
}

function stripTrailingPeriod(text: string): string {
  return text.endsWith(".") ? text.slice(0, -1).trim() : text.trim();
}

/** Splits a priced/sheet item into bold title, optional leading dimension, and spec detail. */
export function parsePricedItem(raw: string): PricedListItem {
  const cleaned = raw.trim();
  const commaIdx = firstTopLevelIndex(cleaned, ",");
  if (commaIdx > 0) {
    const title = cleaned.slice(0, commaIdx).trim();
    const rest = cleaned.slice(commaIdx + 1).trim();
    const dimMatch = LEADING_DIM_RE.exec(rest);
    if (dimMatch) {
      const size = dimMatch[1].trim();
      const afterDim = rest.slice(dimMatch[0].length).replace(/^[\s,;–—-]+/, "").trim();
      return { title, size, detail: afterDim || null };
    }
    return { title, size: null, detail: rest || null };
  }

  // Fallback when item has no top-level comma but ends with a detailed parenthetical.
  const parenMatch = /^(.+?)\s*\(([^()]{12,})\)\.?$/.exec(cleaned);
  if (parenMatch) {
    return {
      title: parenMatch[1].trim(),
      size: null,
      detail: parenMatch[2].trim(),
    };
  }

  return { title: cleaned, size: null, detail: null };
}

/** Parses one board or finish cost line from briefPriceBoards output. */
export function parseCostLine(rawLine: string): CostRow | null {
  const { text } = stripBullet(rawLine);
  if (!text) return null;

  const board = BOARD_COST_RE.exec(text);
  if (board) {
    const rawName = board[1].trim();
    const qty = board[2].trim();
    const cost = board[3].trim();
    const rawUsage = board[4]?.trim() ?? null;
    const commaIdx = firstTopLevelIndex(rawName, ",");
    const material = commaIdx > 0 ? rawName.slice(0, commaIdx).trim() : rawName;
    const spec = commaIdx > 0 ? rawName.slice(commaIdx + 1).trim() : null;
    const usage = rawUsage ? rawUsage.replace(/\s*;\s*/g, " · ") : null;
    return { material, spec, qty, usage, cost, kind: "board" };
  }

  const finish = FINISH_COST_RE.exec(text);
  if (finish) {
    const rawLabel = finish[1].trim();
    const cost = finish[2].trim();
    const commaIdx = firstTopLevelIndex(rawLabel, ",");
    const material = commaIdx > 0 ? rawLabel.slice(0, commaIdx).trim() : rawLabel;
    if (RESERVED_FINISH_LABELS.test(material) || material.length > 56) return null;
    const usage = commaIdx > 0 ? rawLabel.slice(commaIdx + 1).trim() : null;
    return { material, spec: null, qty: null, usage, cost, kind: "finish" };
  }

  return null;
}

function parseOtherCosts(line: string): OtherCostsSummary | null {
  const { text } = stripBullet(line);
  const match = OTHER_COSTS_RE.exec(text);
  if (!match) return null;
  return {
    amount: match[1].trim(),
    details: match[2]?.trim() || null,
  };
}

function parseEstimatedItems(body: string): EstimatedItem[] {
  const clean = stripTrailingPeriod(body);
  return splitTopLevel(clean, ",").map((entry) => {
    const paren = /^(.+?)\s*\(([^()]*\$[^()]*)\)$/.exec(entry.trim());
    if (paren) {
      return {
        label: paren[1].trim(),
        price: paren[2].trim(),
      };
    }
    return { label: entry.trim(), price: null };
  });
}

function parsePastJobs(body: string): PastJobItem[] {
  const clean = stripTrailingPeriod(body);
  if (/^none\b/i.test(clean)) return [];
  const entries = splitTopLevel(clean, ",");
  const parsed: PastJobItem[] = [];
  for (const entry of entries) {
    const match = /^(PI[\s-]?\d+[A-Za-z0-9-]*)(?:\s+(\$[\d,]+(?:\.\d{2})?))?(?:\s*\(([^)]+)\))?/.exec(entry.trim());
    if (!match) return [];
    parsed.push({
      code: match[1].trim(),
      amount: match[2]?.trim() ?? null,
      name: match[3]?.trim() ?? null,
    });
  }
  return parsed;
}

function isMarkdownTableSeparator(line: string): TableAlignment[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes("|") && !/^:?-+:?$/.test(trimmed)) return null;
  const cells = splitMarkdownRow(trimmed);
  if (cells.length < 2) return null;
  const alignments: TableAlignment[] = [];
  for (const cell of cells) {
    if (!/^:?-{2,}:?$/.test(cell)) return null;
    if (cell.startsWith(":") && cell.endsWith(":")) alignments.push("center");
    else if (cell.endsWith(":")) alignments.push("right");
    else alignments.push("left");
  }
  return alignments;
}

function splitMarkdownRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((cell) => cell.trim());
}

function isSpecialLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (/^#{1,3}\s+/.test(trimmed)) return true;
  if (PRICED_HEADER_RE.test(trimmed)) return true;
  if (OTHER_COSTS_RE.test(trimmed)) return true;
  if (TOTAL_COST_RE.test(trimmed)) return true;
  if (ESTIMATED_RE.test(trimmed)) return true;
  if (ASSUMED_RE.test(trimmed)) return true;
  if (PAST_JOBS_RE.test(trimmed)) return true;
  if (parseCostLine(trimmed)) return true;
  return false;
}

function tryKeyValueTable(items: string[]): Array<{ label: string; value: string }> | null {
  if (items.length < 2) return null;
  const rows: Array<{ label: string; value: string }> = [];
  for (const item of items) {
    // Strip optional bold wrapper around the label (e.g. **Material:** 17 mm MDF)
    const match = /^(?:\*\*([^*:\n]{2,36}):?\*\*|([^:\n]{2,36}))\s*:\s+(.+)$/.exec(item.trim());
    if (!match) return null;
    const label = (match[1] ?? match[2] ?? "").replace(/:$/, "").trim();
    const value = match[3].trim();
    if (!label || !value || /^https?$/i.test(label)) return null;
    rows.push({ label, value });
  }
  return rows;
}

/** Parses an assistant reply into structured blocks for clean studio rendering. */
export function parseReplyBlocks(text: string): ReplyBlock[] {
  const lines = text.split("\n");
  const blocks: ReplyBlock[] = [];
  let prose: string[] = [];
  let i = 0;

  const flushProse = () => {
    const joined = prose.join("\n").trim();
    if (joined) {
      // Split blank-line-separated paragraphs cleanly
      for (const chunk of joined.split(/\n{2,}/)) {
        const trimmed = chunk.trim();
        if (trimmed) blocks.push({ kind: "paragraph", text: trimmed });
      }
    }
    prose = [];
  };

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      prose.push(raw);
      i += 1;
      continue;
    }

    // 1. Markdown headings
    const heading = /^\s*(#{1,3})\s+(.+)$/.exec(raw);
    if (heading) {
      flushProse();
      blocks.push({
        kind: "heading",
        level: Math.min(heading[1].length, 3) as 1 | 2 | 3,
        text: heading[2].trim(),
      });
      i += 1;
      continue;
    }

    // 2. Markdown pipe table
    if (trimmed.includes("|") && i + 1 < lines.length) {
      const alignments = isMarkdownTableSeparator(lines[i + 1]);
      if (alignments) {
        const headers = splitMarkdownRow(trimmed);
        if (headers.length === alignments.length) {
          flushProse();
          const rows: string[][] = [];
          i += 2;
          while (i < lines.length && lines[i].trim().includes("|")) {
            const cells = splitMarkdownRow(lines[i]);
            if (cells.length === 0) break;
            rows.push(cells);
            i += 1;
          }
          blocks.push({ kind: "table", headers, alignments, rows });
          continue;
        }
      }
    }

    // 3. "Priced:" / "From the sheet:" section
    const pricedHeader = PRICED_HEADER_RE.exec(trimmed);
    if (pricedHeader) {
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j += 1;
      const collected: PricedListItem[] = [];
      let sawBullets = false;
      while (j < lines.length) {
        const candidate = lines[j];
        const candidateTrimmed = candidate.trim();
        if (!candidateTrimmed) {
          // If bulleted, check if next non-empty line is another bullet
          let peek = j + 1;
          while (peek < lines.length && !lines[peek].trim()) peek += 1;
          if (sawBullets && peek < lines.length && /^\s*[-*•]\s+/.test(lines[peek])) {
            j = peek;
            continue;
          }
          break;
        }
        if (isSpecialLine(candidateTrimmed)) break;
        const { isBullet, text: itemText } = stripBullet(candidate);
        if (collected.length === 0) sawBullets = isBullet;
        else if (sawBullets && !isBullet) break;
        collected.push(parsePricedItem(itemText));
        j += 1;
      }
      if (collected.length > 0) {
        flushProse();
        blocks.push({ kind: "priced-list", title: pricedHeader[1], items: collected });
        i = j;
        continue;
      }
    }

    // 4. Cost rows (boards & finishes)
    const firstCost = parseCostLine(raw);
    if (firstCost) {
      const rows: CostRow[] = [firstCost];
      let j = i + 1;
      while (j < lines.length) {
        const nextLine = lines[j];
        if (!nextLine.trim()) break;
        const parsed = parseCostLine(nextLine);
        if (!parsed) break;
        rows.push(parsed);
        j += 1;
      }
      const hasBoard = rows.some((row) => row.kind === "board");
      if (hasBoard || rows.length >= 2) {
        flushProse();
        let otherCosts: OtherCostsSummary | undefined;
        let total: string | undefined;
        // Peek across at most one blank line to attach immediately following Other costs / Total
        let k = j;
        while (k < lines.length) {
          let nextNonEmpty = k;
          while (nextNonEmpty < lines.length && !lines[nextNonEmpty].trim()) nextNonEmpty += 1;
          if (nextNonEmpty >= lines.length || nextNonEmpty - k > 1) break;
          const maybeOther = !otherCosts ? parseOtherCosts(lines[nextNonEmpty]) : null;
          if (maybeOther) {
            otherCosts = maybeOther;
            k = nextNonEmpty + 1;
            continue;
          }
          const maybeTotal = !total ? TOTAL_COST_RE.exec(lines[nextNonEmpty].trim()) : null;
          if (maybeTotal) {
            total = maybeTotal[1].trim();
            k = nextNonEmpty + 1;
            continue;
          }
          break;
        }
        blocks.push({ kind: "cost-table", rows, otherCosts, total });
        i = k;
        continue;
      }
    }

    // 5. Standalone "Other costs: $X (...)"
    const standaloneOther = parseOtherCosts(raw);
    if (standaloneOther) {
      flushProse();
      blocks.push({ kind: "other-costs", summary: standaloneOther });
      i += 1;
      continue;
    }

    // 6. "Estimated: ..."
    const estimated = ESTIMATED_RE.exec(trimmed);
    if (estimated) {
      flushProse();
      blocks.push({ kind: "estimated", items: parseEstimatedItems(estimated[1]) });
      i += 1;
      continue;
    }

    // 7. "Assumed: ..."
    const assumed = ASSUMED_RE.exec(trimmed);
    if (assumed) {
      flushProse();
      const items = splitTopLevel(stripTrailingPeriod(assumed[1]), ",");
      blocks.push({ kind: "assumed", items });
      i += 1;
      continue;
    }

    // 8. "Past jobs: ..."
    const pastJobs = PAST_JOBS_RE.exec(trimmed);
    if (pastJobs) {
      flushProse();
      blocks.push({ kind: "past-jobs", raw: pastJobs[1].trim(), items: parsePastJobs(pastJobs[1]) });
      i += 1;
      continue;
    }

    // 9. Bullet / ordered lists (auto-upgrading uniform Key: Value lists to clean 2-col tables)
    const bullet = /^\s*[-*•]\s+(.+)$/.exec(raw);
    const numbered = /^\s*\d+[.)]\s+(.+)$/.exec(raw);
    if (bullet || numbered) {
      flushProse();
      const ordered = Boolean(numbered);
      const items: string[] = [];
      while (i < lines.length) {
        const line = lines[i];
        const m = ordered ? /^\s*\d+[.)]\s+(.+)$/.exec(line) : /^\s*[-*•]\s+(.+)$/.exec(line);
        if (!m) break;
        items.push(m[1].trim());
        i += 1;
      }
      const kvRows = !ordered ? tryKeyValueTable(items) : null;
      if (kvRows) {
        blocks.push({ kind: "kv-table", rows: kvRows });
      } else {
        blocks.push({ kind: "list", ordered, items });
      }
      continue;
    }

    prose.push(raw);
    i += 1;
  }

  flushProse();
  return blocks;
}
