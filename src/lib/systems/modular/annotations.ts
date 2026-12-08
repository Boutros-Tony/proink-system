import type { CompiledModel, CompiledPart } from "./compile";
import { partBounds, type Bounds } from "./geometry";
import type { DesignDocument } from "./schema";

export type Point3 = [number, number, number];

export type AnnotationKind = "overall" | "size" | "space";
export type AnnotationAxis = "x" | "y" | "z";

export type DimensionAnnotation = {
  id: string;
  kind: AnnotationKind;
  axis: AnnotationAxis;
  /** Measured length in mm. */
  valueMm: number;
  /** Formatted dimension text, e.g. "1,200 mm" or "Ø 500 mm". */
  label: string;
  /** Short axis or role cue ("W", "D", "H", "Ø", etc.). */
  prefix?: string;
  /** Geometry point A in design mm. */
  anchorA: Point3;
  /** Geometry point B in design mm. */
  anchorB: Point3;
  /** Dimension line endpoint A in design mm. */
  lineA: Point3;
  /** Dimension line endpoint B in design mm. */
  lineB: Point3;
  /** Label midpoint in design mm. */
  midpoint: Point3;
  /** Higher priority annotations win screen-space decluttering. */
  priority: number;
  /** True when the annotation belongs to the active selection. */
  selected?: boolean;
};

type SceneBox = {
  id: string;
  bounds: Bounds;
  group?: string;
  part?: CompiledPart;
  source: "part" | "panel" | "counter" | "fascia" | "post";
};

const MIN_GAP_MM = 5;
const MIN_ELEMENT_DIM_MM = 45;
const DEDUPE_BUCKET_MM = 4;
const MAX_ANNOTATIONS = 64;

export function formatAnnotationMm(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  const formatted = Number.isInteger(rounded) ? rounded.toLocaleString("en-US") : rounded.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return `${formatted} mm`;
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function mergeBounds(boxes: readonly Bounds[]): Bounds | null {
  if (boxes.length === 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const box of boxes) {
    if (box.minX < minX) minX = box.minX;
    if (box.maxX > maxX) maxX = box.maxX;
    if (box.minY < minY) minY = box.minY;
    if (box.maxY > maxY) maxY = box.maxY;
    if (box.minZ < minZ) minZ = box.minZ;
    if (box.maxZ > maxZ) maxZ = box.maxZ;
  }
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

function boxVolume(box: Bounds) {
  return Math.max(0, box.maxX - box.minX) * Math.max(0, box.maxY - box.minY) * Math.max(0, box.maxZ - box.minZ);
}

function overlap1D(aMin: number, aMax: number, bMin: number, bMax: number): [number, number] | null {
  const start = Math.max(aMin, bMin);
  const end = Math.min(aMax, bMax);
  return end - start > 1 ? [start, end] : null;
}

function pointInsideAxisBox(box: Bounds, x: number, y: number, z: number, pad = 0.5) {
  return (
    x >= box.minX - pad &&
    x <= box.maxX + pad &&
    y >= box.minY - pad &&
    y <= box.maxY + pad &&
    z >= box.minZ - pad &&
    z <= box.maxZ + pad
  );
}

function segmentBlocked(
  axis: AnnotationAxis,
  start: number,
  end: number,
  fixed1: number,
  fixed2: number,
  boxes: readonly SceneBox[],
  ignoreA: string,
  ignoreB: string,
): boolean {
  const lo = Math.min(start, end) + 1;
  const hi = Math.max(start, end) - 1;
  if (hi <= lo) return false;
  for (const item of boxes) {
    if (item.id === ignoreA || item.id === ignoreB) continue;
    const b = item.bounds;
    if (axis === "x") {
      if (b.maxX <= lo || b.minX >= hi) continue;
      if (fixed1 >= b.minY - 0.5 && fixed1 <= b.maxY + 0.5 && fixed2 >= b.minZ - 0.5 && fixed2 <= b.maxZ + 0.5) return true;
    } else if (axis === "y") {
      if (b.maxY <= lo || b.minY >= hi) continue;
      if (fixed1 >= b.minX - 0.5 && fixed1 <= b.maxX + 0.5 && fixed2 >= b.minZ - 0.5 && fixed2 <= b.maxZ + 0.5) return true;
    } else {
      if (b.maxZ <= lo || b.minZ >= hi) continue;
      if (fixed1 >= b.minX - 0.5 && fixed1 <= b.maxX + 0.5 && fixed2 >= b.minY - 0.5 && fixed2 <= b.maxY + 0.5) return true;
    }
  }
  return false;
}

/** Pick an unobstructed point in the 2D overlap window between two boxes so the gap line passes through open air. */
function findClearLinePosition(
  axis: AnnotationAxis,
  start: number,
  end: number,
  range1: [number, number],
  range2: [number, number],
  boxes: readonly SceneBox[],
  ignoreA: string,
  ignoreB: string,
): [number, number] | null {
  const mid1 = (range1[0] + range1[1]) / 2;
  const mid2 = (range2[0] + range2[1]) / 2;
  const span1 = range1[1] - range1[0];
  const span2 = range2[1] - range2[0];
  const inset1 = Math.min(span1 * 0.15, 35);
  const inset2 = Math.min(span2 * 0.15, 35);

  // Order candidates to prefer front-facing, visible positions first.
  let candidates: [number, number][];
  if (axis === "y") {
    // range1 = X, range2 = Z (prefer front edge of overlap so it's visible from front/3D)
    const frontZ = range2[1] - Math.min(inset2, 12);
    candidates = [
      [mid1, frontZ],
      [mid1, mid2],
      [range1[0] + inset1, frontZ],
      [range1[1] - inset1, frontZ],
      [range1[0] + inset1, mid2],
      [range1[1] - inset1, mid2],
    ];
  } else if (axis === "x") {
    // range1 = Y, range2 = Z (prefer front edge, mid-height or lower-mid height)
    const frontZ = range2[1] - Math.min(inset2, 12);
    candidates = [
      [mid1, frontZ],
      [range1[0] + span1 * 0.3, frontZ],
      [range1[0] + span1 * 0.7, frontZ],
      [mid1, mid2],
      [range1[0] + span1 * 0.25, mid2],
      [range1[0] + span1 * 0.75, mid2],
      [range1[0] + inset1, frontZ],
      [range1[1] - inset1, frontZ],
    ];
  } else {
    // range1 = X, range2 = Y (prefer floor/low level for walkways, or mid height)
    const lowY = range2[0] + Math.min(span2 * 0.2, 80);
    candidates = [
      [mid1, lowY],
      [mid1, mid2],
      [range1[0] + inset1, lowY],
      [range1[1] - inset1, lowY],
      [mid1, range2[1] - inset2],
    ];
  }

  for (const [c1, c2] of candidates) {
    if (!segmentBlocked(axis, start, end, c1, c2, boxes, ignoreA, ignoreB)) return [c1, c2];
  }
  return null;
}

function collectSceneBoxes(model: CompiledModel, parts: readonly CompiledPart[]): SceneBox[] {
  const items: SceneBox[] = [];
  for (const part of parts) {
    if (part.hidden) continue;
    items.push({ id: `part:${part.id}`, bounds: partBounds(part), group: part.group, part, source: "part" });
  }
  for (const panel of model.panels) {
    const horizontal = panel.edge === "back" || panel.edge === "front";
    const halfX = (horizontal ? panel.width : panel.thickness) / 2;
    const halfY = panel.height / 2;
    const halfZ = (horizontal ? panel.thickness : panel.width) / 2;
    items.push({
      id: `panel:${panel.id}`,
      bounds: {
        minX: panel.x - halfX,
        maxX: panel.x + halfX,
        minY: panel.y - halfY,
        maxY: panel.y + halfY,
        minZ: panel.z - halfZ,
        maxZ: panel.z + halfZ,
      },
      source: "panel",
    });
  }
  for (const counter of model.counters) {
    items.push({
      id: `counter:${counter.id}`,
      bounds: {
        minX: counter.minX,
        maxX: counter.maxX,
        minY: counter.y - counter.height / 2,
        maxY: counter.y + counter.height / 2,
        minZ: counter.minZ,
        maxZ: counter.maxZ,
      },
      source: "counter",
    });
  }
  for (const fascia of model.fascias) {
    const side = fascia.edge === "left" || fascia.edge === "right";
    const halfX = (side ? fascia.thickness : fascia.length) / 2;
    const halfY = fascia.height / 2;
    const halfZ = (side ? fascia.length : fascia.thickness) / 2;
    items.push({
      id: `fascia:${fascia.id}`,
      bounds: {
        minX: fascia.x - halfX,
        maxX: fascia.x + halfX,
        minY: fascia.y - halfY,
        maxY: fascia.y + halfY,
        minZ: fascia.z - halfZ,
        maxZ: fascia.z + halfZ,
      },
      source: "fascia",
    });
  }
  for (const post of model.posts) {
    const half = post.size / 2;
    items.push({
      id: `post:${post.id}`,
      bounds: {
        minX: post.x - half,
        maxX: post.x + half,
        minY: 0,
        maxY: post.height,
        minZ: post.z - half,
        maxZ: post.z + half,
      },
      source: "post",
    });
  }
  return items;
}

function makeAnnotation(input: {
  id: string;
  kind: AnnotationKind;
  axis: AnnotationAxis;
  anchorA: Point3;
  anchorB: Point3;
  offset?: Point3;
  prefix?: string;
  label?: string;
  priority: number;
  selected?: boolean;
}): DimensionAnnotation | null {
  const dx = input.anchorB[0] - input.anchorA[0];
  const dy = input.anchorB[1] - input.anchorA[1];
  const dz = input.anchorB[2] - input.anchorA[2];
  const valueMm = Math.hypot(dx, dy, dz);
  if (!(valueMm >= 1)) return null;
  const off = input.offset ?? [0, 0, 0];
  const lineA: Point3 = [input.anchorA[0] + off[0], input.anchorA[1] + off[1], input.anchorA[2] + off[2]];
  const lineB: Point3 = [input.anchorB[0] + off[0], input.anchorB[1] + off[1], input.anchorB[2] + off[2]];
  const midpoint: Point3 = [(lineA[0] + lineB[0]) / 2, (lineA[1] + lineB[1]) / 2, (lineA[2] + lineB[2]) / 2];
  return {
    id: input.id,
    kind: input.kind,
    axis: input.axis,
    valueMm,
    label: input.label ?? formatAnnotationMm(valueMm),
    prefix: input.prefix,
    anchorA: input.anchorA,
    anchorB: input.anchorB,
    lineA,
    lineB,
    midpoint,
    priority: input.priority,
    selected: input.selected,
  };
}

function nearlySameSpan(aStart: number, aEnd: number, bStart: number, bEnd: number, tol = 3) {
  return Math.abs(aStart - bStart) <= tol && Math.abs(aEnd - bEnd) <= tol;
}

function dedupeIntervalKey(kind: AnnotationKind, axis: AnnotationAxis, start: number, end: number) {
  const a = Math.round(Math.min(start, end) / DEDUPE_BUCKET_MM);
  const b = Math.round(Math.max(start, end) / DEDUPE_BUCKET_MM);
  return `${kind}:${axis}:${a}:${b}`;
}

function isBoxEqual(a: Bounds, b: Bounds, tol = 3) {
  return (
    Math.abs(a.minX - b.minX) <= tol &&
    Math.abs(a.maxX - b.maxX) <= tol &&
    Math.abs(a.minY - b.minY) <= tol &&
    Math.abs(a.maxY - b.maxY) <= tol &&
    Math.abs(a.minZ - b.minZ) <= tol &&
    Math.abs(a.maxZ - b.maxZ) <= tol
  );
}

/** Add W / D / H (or Ø / H for cylinders) annotations around a bounding box. */
function addBoxSizeAnnotations(
  target: DimensionAnnotation[],
  seenIntervals: Set<string>,
  opts: {
    idPrefix: string;
    box: Bounds;
    overall: Bounds;
    offset: number;
    priority: number;
    selected?: boolean;
    isCylinder?: boolean;
    skipOverallMatches?: boolean;
    minDim?: number;
  },
) {
  const { box, overall, offset, priority, selected, isCylinder, skipOverallMatches = true, minDim = 1 } = opts;
  const w = box.maxX - box.minX;
  const h = box.maxY - box.minY;
  const d = box.maxZ - box.minZ;

  // Width (X) — front-bottom edge of box
  if (w >= minDim && (!skipOverallMatches || !nearlySameSpan(box.minX, box.maxX, overall.minX, overall.maxX))) {
    const key = dedupeIntervalKey("size", "x", box.minX, box.maxX);
    if (selected || !seenIntervals.has(key)) {
      const ann = makeAnnotation({
        id: `${opts.idPrefix}:w`,
        kind: "size",
        axis: "x",
        anchorA: [box.minX, box.minY, box.maxZ],
        anchorB: [box.maxX, box.minY, box.maxZ],
        offset: [0, 0, offset],
        prefix: isCylinder ? "Ø" : "W",
        label: isCylinder ? `Ø ${formatAnnotationMm(w)}` : formatAnnotationMm(w),
        priority,
        selected,
      });
      if (ann) {
        target.push(ann);
        seenIntervals.add(key);
      }
    }
  }

  // Height (Y) — left-front edge of box
  if (h >= minDim && (!skipOverallMatches || !nearlySameSpan(box.minY, box.maxY, overall.minY, overall.maxY))) {
    const key = dedupeIntervalKey("size", "y", box.minY, box.maxY);
    if (selected || !seenIntervals.has(key)) {
      const ann = makeAnnotation({
        id: `${opts.idPrefix}:h`,
        kind: "size",
        axis: "y",
        anchorA: [box.minX, box.minY, box.maxZ],
        anchorB: [box.minX, box.maxY, box.maxZ],
        offset: [-offset, 0, 0],
        prefix: "H",
        priority,
        selected,
      });
      if (ann) {
        target.push(ann);
        seenIntervals.add(key);
      }
    }
  }

  // Depth (Z) — right-bottom edge of box (omit for cylinders since depth === diameter)
  if (!isCylinder && d >= minDim && (!skipOverallMatches || !nearlySameSpan(box.minZ, box.maxZ, overall.minZ, overall.maxZ))) {
    const key = dedupeIntervalKey("size", "z", box.minZ, box.maxZ);
    if (selected || !seenIntervals.has(key)) {
      const ann = makeAnnotation({
        id: `${opts.idPrefix}:d`,
        kind: "size",
        axis: "z",
        anchorA: [box.maxX, box.minY, box.minZ],
        anchorB: [box.maxX, box.minY, box.maxZ],
        offset: [offset, 0, 0],
        prefix: "D",
        priority,
        selected,
      });
      if (ann) {
        target.push(ann);
        seenIntervals.add(key);
      }
    }
  }
}

/** Add clearances from a selected bounding box to its nearest neighbors on all 6 sides + floor. */
function addSelectionSpaces(
  target: DimensionAnnotation[],
  seenIntervals: Set<string>,
  selBounds: Bounds,
  others: readonly SceneBox[],
) {
  // -Y (below, or down to floor y = 0)
  let bestBelow: { gap: number; topY: number; rx: [number, number]; rz: [number, number] } | null = null;
  for (const other of others) {
    const b = other.bounds;
    if (b.maxY > selBounds.minY + 1) continue;
    const rx = overlap1D(selBounds.minX, selBounds.maxX, b.minX, b.maxX);
    const rz = overlap1D(selBounds.minZ, selBounds.maxZ, b.minZ, b.maxZ);
    if (!rx || !rz) continue;
    const gap = selBounds.minY - b.maxY;
    if (!bestBelow || gap < bestBelow.gap) bestBelow = { gap, topY: b.maxY, rx, rz };
  }
  if (bestBelow && bestBelow.gap >= MIN_GAP_MM) {
    const x = (bestBelow.rx[0] + bestBelow.rx[1]) / 2;
    const z = bestBelow.rz[1];
    const ann = makeAnnotation({
      id: "sel:space:below",
      kind: "space",
      axis: "y",
      anchorA: [x, bestBelow.topY, z],
      anchorB: [x, selBounds.minY, z],
      priority: 92,
      selected: true,
    });
    if (ann) {
      target.push(ann);
      seenIntervals.add(dedupeIntervalKey("space", "y", bestBelow.topY, selBounds.minY));
    }
  } else if (!bestBelow && selBounds.minY >= MIN_GAP_MM) {
    const x = (selBounds.minX + selBounds.maxX) / 2;
    const z = selBounds.maxZ;
    const ann = makeAnnotation({
      id: "sel:space:floor",
      kind: "space",
      axis: "y",
      anchorA: [x, 0, z],
      anchorB: [x, selBounds.minY, z],
      priority: 92,
      selected: true,
    });
    if (ann) {
      target.push(ann);
      seenIntervals.add(dedupeIntervalKey("space", "y", 0, selBounds.minY));
    }
  }

  // +Y (above)
  let bestAbove: { gap: number; botY: number; rx: [number, number]; rz: [number, number] } | null = null;
  for (const other of others) {
    const b = other.bounds;
    if (b.minY < selBounds.maxY - 1) continue;
    const rx = overlap1D(selBounds.minX, selBounds.maxX, b.minX, b.maxX);
    const rz = overlap1D(selBounds.minZ, selBounds.maxZ, b.minZ, b.maxZ);
    if (!rx || !rz) continue;
    const gap = b.minY - selBounds.maxY;
    if (!bestAbove || gap < bestAbove.gap) bestAbove = { gap, botY: b.minY, rx, rz };
  }
  if (bestAbove && bestAbove.gap >= MIN_GAP_MM) {
    const x = (bestAbove.rx[0] + bestAbove.rx[1]) / 2;
    const z = bestAbove.rz[1];
    const ann = makeAnnotation({
      id: "sel:space:above",
      kind: "space",
      axis: "y",
      anchorA: [x, selBounds.maxY, z],
      anchorB: [x, bestAbove.botY, z],
      priority: 92,
      selected: true,
    });
    if (ann) {
      target.push(ann);
      seenIntervals.add(dedupeIntervalKey("space", "y", selBounds.maxY, bestAbove.botY));
    }
  }

  // -X (left)
  let bestLeft: { gap: number; edgeX: number; ry: [number, number]; rz: [number, number] } | null = null;
  for (const other of others) {
    const b = other.bounds;
    if (b.maxX > selBounds.minX + 1) continue;
    const ry = overlap1D(selBounds.minY, selBounds.maxY, b.minY, b.maxY);
    const rz = overlap1D(selBounds.minZ, selBounds.maxZ, b.minZ, b.maxZ);
    if (!ry || !rz) continue;
    const gap = selBounds.minX - b.maxX;
    if (!bestLeft || gap < bestLeft.gap) bestLeft = { gap, edgeX: b.maxX, ry, rz };
  }
  if (bestLeft && bestLeft.gap >= MIN_GAP_MM) {
    const y = (bestLeft.ry[0] + bestLeft.ry[1]) / 2;
    const z = bestLeft.rz[1];
    const ann = makeAnnotation({
      id: "sel:space:left",
      kind: "space",
      axis: "x",
      anchorA: [bestLeft.edgeX, y, z],
      anchorB: [selBounds.minX, y, z],
      priority: 91,
      selected: true,
    });
    if (ann) {
      target.push(ann);
      seenIntervals.add(dedupeIntervalKey("space", "x", bestLeft.edgeX, selBounds.minX));
    }
  }

  // +X (right)
  let bestRight: { gap: number; edgeX: number; ry: [number, number]; rz: [number, number] } | null = null;
  for (const other of others) {
    const b = other.bounds;
    if (b.minX < selBounds.maxX - 1) continue;
    const ry = overlap1D(selBounds.minY, selBounds.maxY, b.minY, b.maxY);
    const rz = overlap1D(selBounds.minZ, selBounds.maxZ, b.minZ, b.maxZ);
    if (!ry || !rz) continue;
    const gap = b.minX - selBounds.maxX;
    if (!bestRight || gap < bestRight.gap) bestRight = { gap, edgeX: b.minX, ry, rz };
  }
  if (bestRight && bestRight.gap >= MIN_GAP_MM) {
    const y = (bestRight.ry[0] + bestRight.ry[1]) / 2;
    const z = bestRight.rz[1];
    const ann = makeAnnotation({
      id: "sel:space:right",
      kind: "space",
      axis: "x",
      anchorA: [selBounds.maxX, y, z],
      anchorB: [bestRight.edgeX, y, z],
      priority: 91,
      selected: true,
    });
    if (ann) {
      target.push(ann);
      seenIntervals.add(dedupeIntervalKey("space", "x", selBounds.maxX, bestRight.edgeX));
    }
  }

  // -Z (back)
  let bestBack: { gap: number; edgeZ: number; rx: [number, number]; ry: [number, number] } | null = null;
  for (const other of others) {
    const b = other.bounds;
    if (b.maxZ > selBounds.minZ + 1) continue;
    const rx = overlap1D(selBounds.minX, selBounds.maxX, b.minX, b.maxX);
    const ry = overlap1D(selBounds.minY, selBounds.maxY, b.minY, b.maxY);
    if (!rx || !ry) continue;
    const gap = selBounds.minZ - b.maxZ;
    if (!bestBack || gap < bestBack.gap) bestBack = { gap, edgeZ: b.maxZ, rx, ry };
  }
  if (bestBack && bestBack.gap >= MIN_GAP_MM) {
    const x = (bestBack.rx[0] + bestBack.rx[1]) / 2;
    const y = (bestBack.ry[0] + bestBack.ry[1]) / 2;
    const ann = makeAnnotation({
      id: "sel:space:back",
      kind: "space",
      axis: "z",
      anchorA: [x, y, bestBack.edgeZ],
      anchorB: [x, y, selBounds.minZ],
      priority: 91,
      selected: true,
    });
    if (ann) {
      target.push(ann);
      seenIntervals.add(dedupeIntervalKey("space", "z", bestBack.edgeZ, selBounds.minZ));
    }
  }

  // +Z (front)
  let bestFront: { gap: number; edgeZ: number; rx: [number, number]; ry: [number, number] } | null = null;
  for (const other of others) {
    const b = other.bounds;
    if (b.minZ < selBounds.maxZ - 1) continue;
    const rx = overlap1D(selBounds.minX, selBounds.maxX, b.minX, b.maxX);
    const ry = overlap1D(selBounds.minY, selBounds.maxY, b.minY, b.maxY);
    if (!rx || !ry) continue;
    const gap = b.minZ - selBounds.maxZ;
    if (!bestFront || gap < bestFront.gap) bestFront = { gap, edgeZ: b.minZ, rx, ry };
  }
  if (bestFront && bestFront.gap >= MIN_GAP_MM) {
    const x = (bestFront.rx[0] + bestFront.rx[1]) / 2;
    const y = (bestFront.ry[0] + bestFront.ry[1]) / 2;
    const ann = makeAnnotation({
      id: "sel:space:front",
      kind: "space",
      axis: "z",
      anchorA: [x, y, selBounds.maxZ],
      anchorB: [x, y, bestFront.edgeZ],
      priority: 91,
      selected: true,
    });
    if (ann) {
      target.push(ann);
      seenIntervals.add(dedupeIntervalKey("space", "z", selBounds.maxZ, bestFront.edgeZ));
    }
  }
}

/** Detect clear vertical & horizontal spaces between drawn elements. */
function addSceneSpaces(
  target: DimensionAnnotation[],
  seenIntervals: Set<string>,
  boxes: readonly SceneBox[],
  priorityBoost: number,
) {
  // Exclude thin frame posts from cluttering pairwise gaps when panels already represent walls.
  const hasPanels = boxes.some((item) => item.source === "panel");
  const gapBoxes = boxes.filter((item) => !(hasPanels && item.source === "post"));

  // 1. Vertical clear heights (Y): lower -> immediate upper overlapping in XZ, plus floor clearances.
  const byMinY = [...gapBoxes].sort((a, b) => a.bounds.minY - b.bounds.minY || b.bounds.maxZ - a.bounds.maxZ || a.bounds.minX - b.bounds.minX);
  type GapCandidate = {
    key: string;
    axis: AnnotationAxis;
    gap: number;
    anchorA: Point3;
    anchorB: Point3;
    score: number;
    id: string;
  };
  const bestByKey = new Map<string, GapCandidate>();

  const consider = (candidate: GapCandidate) => {
    if (seenIntervals.has(candidate.key)) return;
    const existing = bestByKey.get(candidate.key);
    if (!existing || candidate.score > existing.score) {
      bestByKey.set(candidate.key, candidate);
    }
  };

  for (let i = 0; i < byMinY.length; i += 1) {
    const lower = byMinY[i];
    // Find nearest upper neighbor overlapping in XZ
    let nearestUpper: { item: SceneBox; gap: number; rx: [number, number]; rz: [number, number] } | null = null;
    for (let j = i + 1; j < byMinY.length; j += 1) {
      const upper = byMinY[j];
      if (upper.bounds.minY < lower.bounds.maxY - 1) continue;
      const rx = overlap1D(lower.bounds.minX, lower.bounds.maxX, upper.bounds.minX, upper.bounds.maxX);
      const rz = overlap1D(lower.bounds.minZ, lower.bounds.maxZ, upper.bounds.minZ, upper.bounds.maxZ);
      if (!rx || !rz) continue;
      const gap = upper.bounds.minY - lower.bounds.maxY;
      if (gap < MIN_GAP_MM) {
        // Touching directly — blocks further vertical gap through this overlap
        nearestUpper = null;
        break;
      }
      if (!nearestUpper || gap < nearestUpper.gap) {
        nearestUpper = { item: upper, gap, rx, rz };
      }
    }
    if (nearestUpper) {
      const clearPos = findClearLinePosition(
        "y",
        lower.bounds.maxY,
        nearestUpper.item.bounds.minY,
        nearestUpper.rx,
        nearestUpper.rz,
        gapBoxes,
        lower.id,
        nearestUpper.item.id,
      );
      if (clearPos) {
        const [x, z] = clearPos;
        const overlapArea = (nearestUpper.rx[1] - nearestUpper.rx[0]) * (nearestUpper.rz[1] - nearestUpper.rz[0]);
        consider({
          key: dedupeIntervalKey("space", "y", lower.bounds.maxY, nearestUpper.item.bounds.minY),
          axis: "y",
          gap: nearestUpper.gap,
          anchorA: [x, lower.bounds.maxY, z],
          anchorB: [x, nearestUpper.item.bounds.minY, z],
          score: overlapArea * 0.001 + z * 0.5 + nearestUpper.gap,
          id: `space:y:${lower.id}:${nearestUpper.item.id}`,
        });
      }
    }

    // Floor clearance for elevated elements with nothing directly underneath
    if (lower.bounds.minY >= 25) {
      let hasSupportBelow = false;
      for (let k = 0; k < i; k += 1) {
        const below = byMinY[k];
        if (below.bounds.maxY > lower.bounds.minY + 1) continue;
        if (
          overlap1D(lower.bounds.minX, lower.bounds.maxX, below.bounds.minX, below.bounds.maxX) &&
          overlap1D(lower.bounds.minZ, lower.bounds.maxZ, below.bounds.minZ, below.bounds.maxZ)
        ) {
          hasSupportBelow = true;
          break;
        }
      }
      if (!hasSupportBelow) {
        const x = (lower.bounds.minX + lower.bounds.maxX) / 2;
        const z = lower.bounds.maxZ;
        if (!segmentBlocked("y", 0, lower.bounds.minY, x, z, gapBoxes, lower.id, "__floor__")) {
          consider({
            key: dedupeIntervalKey("space", "y", 0, lower.bounds.minY),
            axis: "y",
            gap: lower.bounds.minY,
            anchorA: [x, 0, z],
            anchorB: [x, lower.bounds.minY, z],
            score: boxVolume(lower.bounds) * 1e-6 + lower.bounds.minY,
            id: `space:y:floor:${lower.id}`,
          });
        }
      }
    }
  }

  // 2. Horizontal X clear spaces: left -> immediate right overlapping in YZ
  const byMinX = [...gapBoxes].sort((a, b) => a.bounds.minX - b.bounds.minX || b.bounds.maxZ - a.bounds.maxZ);
  for (let i = 0; i < byMinX.length; i += 1) {
    const left = byMinX[i];
    // Collect unobstructed right neighbors (could be a nearby small piece at one height AND a wide internal span at another height)
    const testedRight = new Set<string>();
    for (let j = i + 1; j < byMinX.length; j += 1) {
      const right = byMinX[j];
      const gap = right.bounds.minX - left.bounds.maxX;
      if (gap < MIN_GAP_MM) continue;
      const ry = overlap1D(left.bounds.minY, left.bounds.maxY, right.bounds.minY, right.bounds.maxY);
      const rz = overlap1D(left.bounds.minZ, left.bounds.maxZ, right.bounds.minZ, right.bounds.maxZ);
      if (!ry || !rz) continue;
      const key = dedupeIntervalKey("space", "x", left.bounds.maxX, right.bounds.minX);
      if (testedRight.has(key)) continue;
      testedRight.add(key);

      const clearPos = findClearLinePosition("x", left.bounds.maxX, right.bounds.minX, ry, rz, gapBoxes, left.id, right.id);
      if (!clearPos) continue;
      const [y, z] = clearPos;
      // Ensure this is a direct gap (no closer box along that exact ray!)
      const overlapArea = (ry[1] - ry[0]) * (rz[1] - rz[0]);
      consider({
        key,
        axis: "x",
        gap,
        anchorA: [left.bounds.maxX, y, z],
        anchorB: [right.bounds.minX, y, z],
        score: overlapArea * 0.001 + gap * 1.2 + z * 0.3,
        id: `space:x:${left.id}:${right.id}`,
      });
    }
  }

  // 3. Horizontal Z clear spaces: back -> immediate front overlapping in XY
  const byMinZ = [...gapBoxes].sort((a, b) => a.bounds.minZ - b.bounds.minZ || a.bounds.minX - b.bounds.minX);
  for (let i = 0; i < byMinZ.length; i += 1) {
    const back = byMinZ[i];
    const testedFront = new Set<string>();
    for (let j = i + 1; j < byMinZ.length; j += 1) {
      const front = byMinZ[j];
      const gap = front.bounds.minZ - back.bounds.maxZ;
      if (gap < MIN_GAP_MM) continue;
      const rx = overlap1D(back.bounds.minX, back.bounds.maxX, front.bounds.minX, front.bounds.maxX);
      const ry = overlap1D(back.bounds.minY, back.bounds.maxY, front.bounds.minY, front.bounds.maxY);
      if (!rx || !ry) continue;
      const key = dedupeIntervalKey("space", "z", back.bounds.maxZ, front.bounds.minZ);
      if (testedFront.has(key)) continue;
      testedFront.add(key);

      const clearPos = findClearLinePosition("z", back.bounds.maxZ, front.bounds.minZ, rx, ry, gapBoxes, back.id, front.id);
      if (!clearPos) continue;
      const [x, y] = clearPos;
      const overlapArea = (rx[1] - rx[0]) * (ry[1] - ry[0]);
      consider({
        key,
        axis: "z",
        gap,
        anchorA: [x, y, back.bounds.maxZ],
        anchorB: [x, y, front.bounds.minZ],
        score: overlapArea * 0.001 + gap * 1.2,
        id: `space:z:${back.id}:${front.id}`,
      });
    }
  }

  // Rank spaces by visual/structural importance so large clear heights & aisles get higher priority than tiny hardware gaps.
  const ranked = [...bestByKey.values()].sort((a, b) => b.score - a.score);
  for (let index = 0; index < ranked.length; index += 1) {
    const item = ranked[index];
    const priority = Math.max(25, 78 + priorityBoost - index * 1.5);
    const ann = makeAnnotation({
      id: item.id,
      kind: "space",
      axis: item.axis,
      anchorA: item.anchorA,
      anchorB: item.anchorB,
      priority,
    });
    if (ann) {
      target.push(ann);
      seenIntervals.add(item.key);
    }
  }
}

/**
 * Compute clean, deduplicated 3D size & spacing annotations for the drawn model.
 * All coordinates are in design millimeters (mm).
 */
export function buildViewportAnnotations(
  document: DesignDocument,
  model: CompiledModel,
  options: {
    /** Active visible parts (pass `shown` from Viewport so live drags update annotations in real time). */
    parts?: readonly CompiledPart[];
    /** Currently selected part/panel IDs. */
    selectedIds?: readonly string[];
  } = {},
): DimensionAnnotation[] {
  const parts = options.parts ?? model.parts;
  const boxes = collectSceneBoxes(model, parts);
  if (boxes.length === 0) return [];

  const overall = mergeBounds(boxes.map((item) => item.bounds));
  if (!overall) return [];

  const span = Math.max(overall.maxX - overall.minX, overall.maxY - overall.minY, overall.maxZ - overall.minZ, 200);
  const outOffset = clamp(span * 0.09, 110, 340);
  const localOffset = clamp(span * 0.035, 36, 95);

  const annotations: DimensionAnnotation[] = [];
  const seenIntervals = new Set<string>();

  // 1. Overall dimensions (W, D, H) of the entire drawn element/stand.
  const singleCylinder = boxes.length === 1 && boxes[0].part?.shape === "cylinder";
  const overallW = makeAnnotation({
    id: "overall:w",
    kind: "overall",
    axis: "x",
    anchorA: [overall.minX, overall.minY, overall.maxZ],
    anchorB: [overall.maxX, overall.minY, overall.maxZ],
    offset: [0, 0, outOffset],
    prefix: singleCylinder ? "Ø" : "W",
    label: singleCylinder ? `Ø ${formatAnnotationMm(overall.maxX - overall.minX)}` : formatAnnotationMm(overall.maxX - overall.minX),
    priority: 100,
  });
  if (overallW) annotations.push(overallW);

  const overallH = makeAnnotation({
    id: "overall:h",
    kind: "overall",
    axis: "y",
    anchorA: [overall.minX, overall.minY, overall.maxZ],
    anchorB: [overall.minX, overall.maxY, overall.maxZ],
    offset: [-outOffset, 0, 0],
    prefix: "H",
    priority: 100,
  });
  if (overallH) annotations.push(overallH);

  if (!singleCylinder) {
    const overallD = makeAnnotation({
      id: "overall:d",
      kind: "overall",
      axis: "z",
      anchorA: [overall.maxX, overall.minY, overall.minZ],
      anchorB: [overall.maxX, overall.minY, overall.maxZ],
      offset: [outOffset, 0, 0],
      prefix: "D",
      priority: 100,
    });
    if (overallD) annotations.push(overallD);
  }

  // 2. Selection sizes & neighbor clearances (highest priority after overall)
  const selectedSet = new Set(options.selectedIds ?? []);
  const selectedBoxes = boxes.filter((item) => {
    if (item.part && selectedSet.has(item.part.id)) return true;
    if (item.source === "panel" && selectedSet.has(item.id.slice("panel:".length))) return true;
    return false;
  });
  const hasSelection = selectedBoxes.length > 0;

  if (hasSelection) {
    const selBounds = mergeBounds(selectedBoxes.map((item) => item.bounds));
    if (selBounds) {
      const selSingleCylinder = selectedBoxes.length === 1 && selectedBoxes[0].part?.shape === "cylinder";
      if (!isBoxEqual(selBounds, overall)) {
        addBoxSizeAnnotations(annotations, seenIntervals, {
          idPrefix: "sel:size",
          box: selBounds,
          overall,
          offset: localOffset,
          priority: 95,
          selected: true,
          isCylinder: selSingleCylinder,
          skipOverallMatches: false,
        });
      }
      const selectedBoxIds = new Set(selectedBoxes.map((item) => item.id));
      const others = boxes.filter((item) => !selectedBoxIds.has(item.id));
      addSelectionSpaces(annotations, seenIntervals, selBounds, others);
    }
  }

  // 3. Clear spaces & gaps across the drawn model (vertical clear heights, aisles, horizontal spacings)
  addSceneSpaces(annotations, seenIntervals, boxes, hasSelection ? -15 : 0);

  // 4. Unit / element sizes (groups, counters, modular bays, or distinct structural parts)
  const sizeBasePriority = hasSelection ? 45 : 68;

  // Group-level bounds (when there are 2+ groups or mixed modular + parts)
  const groupBuckets = new Map<string, Bounds[]>();
  const ungroupedParts: SceneBox[] = [];
  for (const item of boxes) {
    if (item.source !== "part") continue;
    if (item.group) {
      const list = groupBuckets.get(item.group) ?? [];
      list.push(item.bounds);
      groupBuckets.set(item.group, list);
    } else {
      ungroupedParts.push(item);
    }
  }

  // Counters (modular booth)
  for (const item of boxes) {
    if (item.source !== "counter") continue;
    addBoxSizeAnnotations(annotations, seenIntervals, {
      idPrefix: `unit:${item.id}`,
      box: item.bounds,
      overall,
      offset: localOffset,
      priority: sizeBasePriority,
      minDim: MIN_ELEMENT_DIM_MM,
    });
  }

  // Modular wall panel bays (width along each wall)
  for (const panel of model.panels) {
    const horizontal = panel.edge === "back" || panel.edge === "front";
    const axis: AnnotationAxis = horizontal ? "x" : "z";
    const start = horizontal ? panel.x - panel.width / 2 : panel.z - panel.width / 2;
    const end = horizontal ? panel.x + panel.width / 2 : panel.z + panel.width / 2;
    if (nearlySameSpan(start, end, horizontal ? overall.minX : overall.minZ, horizontal ? overall.maxX : overall.maxZ)) continue;
    const key = dedupeIntervalKey("size", axis, start, end);
    if (seenIntervals.has(key)) continue;
    const y = panel.y + panel.height / 2;
    const ann = makeAnnotation({
      id: `panel:bay:${panel.id}`,
      kind: "size",
      axis,
      anchorA: horizontal ? [start, y, panel.z] : [panel.x, y, start],
      anchorB: horizontal ? [end, y, panel.z] : [panel.x, y, end],
      offset: [0, localOffset * 0.75, 0],
      priority: sizeBasePriority - 4,
    });
    if (ann) {
      annotations.push(ann);
      seenIntervals.add(key);
    }
  }

  // Distinct groups when there are multiple groups
  if (groupBuckets.size > 1) {
    for (const [groupId, groupBoundsList] of groupBuckets) {
      const merged = mergeBounds(groupBoundsList);
      if (!merged || isBoxEqual(merged, overall)) continue;
      addBoxSizeAnnotations(annotations, seenIntervals, {
        idPrefix: `group:${groupId}`,
        box: merged,
        overall,
        offset: localOffset,
        priority: sizeBasePriority,
        minDim: MIN_ELEMENT_DIM_MM,
      });
    }
  }

  // Individual structural / standalone parts (sorted largest first so major pieces claim clean dimensions)
  const candidateParts = (groupBuckets.size > 1 ? ungroupedParts : boxes.filter((item) => item.source === "part"))
    .filter((item) => {
      if (!item.part) return false;
      const b = item.bounds;
      const maxDim = Math.max(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ);
      return maxDim >= MIN_ELEMENT_DIM_MM;
    })
    .sort((a, b) => boxVolume(b.bounds) - boxVolume(a.bounds));

  const unassembled = document.assembled !== true;
  const maxPartUnits = unassembled ? 16 : 10;
  for (let index = 0; index < Math.min(candidateParts.length, maxPartUnits); index += 1) {
    const item = candidateParts[index];
    if (isBoxEqual(item.bounds, overall)) continue;
    // Skip tiny/thin equipment items (like hooks) unless selected or unassembled
    if (!unassembled && item.part && Math.min(item.part.width, item.part.height, item.part.depth) < 12 && boxVolume(item.bounds) < 500_000) {
      continue;
    }
    // Check if the label anchor would sit inside another solid box; still OK because offset pushes outward
    const center = {
      x: (item.bounds.minX + item.bounds.maxX) / 2,
      y: (item.bounds.minY + item.bounds.maxY) / 2,
      z: (item.bounds.minZ + item.bounds.maxZ) / 2,
    };
    const buried = boxes.some(
      (other) => other.id !== item.id && pointInsideAxisBox(other.bounds, center.x, center.y, center.z, -2) && boxVolume(other.bounds) > boxVolume(item.bounds) * 2,
    );
    if (buried) continue;
    addBoxSizeAnnotations(annotations, seenIntervals, {
      idPrefix: `part:${item.part?.id ?? index}`,
      box: item.bounds,
      overall,
      offset: localOffset * 0.85,
      priority: Math.max(20, sizeBasePriority - 6 - index * 2),
      isCylinder: item.part?.shape === "cylinder",
      minDim: MIN_ELEMENT_DIM_MM,
    });
  }

  // Sort by priority descending and cap to keep rendering snappy.
  annotations.sort((a, b) => b.priority - a.priority || b.valueMm - a.valueMm || a.id.localeCompare(b.id));
  return annotations.slice(0, MAX_ANNOTATIONS);
}
