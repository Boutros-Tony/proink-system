"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, type RefObject } from "react";
import { BufferAttribute, BufferGeometry, Vector3 } from "three";
import type { DimensionAnnotation, Point3 } from "@/lib/systems/modular/annotations";

type ViewMode = "perspective" | "plan" | "front" | "render";

export type ScreenAnchor = {
  x: number;
  y: number;
  visible: boolean;
};

const noPick = () => null;

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function toWorld(point: Point3, origin: [number, number, number]): [number, number, number] {
  return [origin[0] + point[0] / 1000, origin[1] + point[1] / 1000, origin[2] + point[2] / 1000];
}

function pushSegment(target: number[], a: [number, number, number], b: [number, number, number]) {
  target.push(a[0], a[1], a[2], b[0], b[1], b[2]);
}

function buildLineGeometry(
  annotations: readonly DimensionAnnotation[],
  origin: [number, number, number],
  spanMeters: number,
  skipY: boolean,
): BufferGeometry | null {
  const vertices: number[] = [];
  const baseTick = clamp(spanMeters * 0.013, 0.014, 0.045);

  for (const ann of annotations) {
    if (skipY && ann.axis === "y") continue;
    const a = toWorld(ann.anchorA, origin);
    const b = toWorld(ann.anchorB, origin);
    const la = toWorld(ann.lineA, origin);
    const lb = toWorld(ann.lineB, origin);

    // Main dimension line
    pushSegment(vertices, la, lb);

    const ox = la[0] - a[0];
    const oy = la[1] - a[1];
    const oz = la[2] - a[2];
    const offsetLen = Math.hypot(ox, oy, oz);
    const tick = Math.min(baseTick, Math.max(0.006, (ann.valueMm / 1000) * 0.22));

    if (offsetLen > 0.002) {
      const dx = ox / offsetLen;
      const dy = oy / offsetLen;
      const dz = oz / offsetLen;
      const gap = Math.min(0.018, offsetLen * 0.18);
      const over = Math.min(0.028, Math.max(0.01, offsetLen * 0.22));

      // Extension / witness lines from anchors to just past the dimension line
      pushSegment(
        vertices,
        [a[0] + dx * gap, a[1] + dy * gap, a[2] + dz * gap],
        [la[0] + dx * over, la[1] + dy * over, la[2] + dz * over],
      );
      pushSegment(
        vertices,
        [b[0] + dx * gap, b[1] + dy * gap, b[2] + dz * gap],
        [lb[0] + dx * over, lb[1] + dy * over, lb[2] + dz * over],
      );

      // End ticks along the offset direction
      pushSegment(
        vertices,
        [la[0] - dx * tick, la[1] - dy * tick, la[2] - dz * tick],
        [la[0] + dx * tick, la[1] + dy * tick, la[2] + dz * tick],
      );
      pushSegment(
        vertices,
        [lb[0] - dx * tick, lb[1] - dy * tick, lb[2] - dz * tick],
        [lb[0] + dx * tick, lb[1] + dy * tick, lb[2] + dz * tick],
      );
    } else {
      // Internal space/gap line: crisp perpendicular end-cap cross ticks on both orthogonal axes
      if (ann.axis !== "x") {
        pushSegment(vertices, [la[0] - tick, la[1], la[2]], [la[0] + tick, la[1], la[2]]);
        pushSegment(vertices, [lb[0] - tick, lb[1], lb[2]], [lb[0] + tick, lb[1], lb[2]]);
      }
      if (ann.axis !== "y" && !skipY) {
        pushSegment(vertices, [la[0], la[1] - tick, la[2]], [la[0], la[1] + tick, la[2]]);
        pushSegment(vertices, [lb[0], lb[1] - tick, lb[2]], [lb[0], lb[1] + tick, lb[2]]);
      }
      if (ann.axis !== "z") {
        pushSegment(vertices, [la[0], la[1], la[2] - tick], [la[0], la[1], la[2] + tick]);
        pushSegment(vertices, [lb[0], lb[1], lb[2] - tick], [lb[0], lb[1], lb[2] + tick]);
      }
    }
  }

  if (vertices.length === 0) return null;
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(vertices), 3));
  return geometry;
}

function DualPassLines({ geometry, color, opacity = 0.9 }: { geometry: BufferGeometry | null; color: string; opacity?: number }) {
  if (!geometry) return null;
  return (
    <>
      <lineSegments geometry={geometry} raycast={noPick} renderOrder={6}>
        <lineBasicMaterial color={color} transparent opacity={opacity} depthTest />
      </lineSegments>
      <lineSegments geometry={geometry} raycast={noPick} renderOrder={6}>
        <lineBasicMaterial color={color} transparent opacity={0.22} depthTest={false} />
      </lineSegments>
    </>
  );
}

/**
 * Renders 3D architectural dimension & spacing lines inside the Three.js Canvas and projects label badges
 * onto the DOM overlay each frame without causing React re-renders (safe under React 19).
 */
export function ViewportAnnotations3D({
  annotations,
  origin,
  span,
  view,
  labelRefs,
  labelSizesRef,
  selectionAnchorRef,
}: {
  annotations: readonly DimensionAnnotation[];
  origin: [number, number, number];
  span: number;
  view: ViewMode;
  labelRefs: RefObject<Map<string, HTMLDivElement>>;
  labelSizesRef: RefObject<Map<string, [number, number]>>;
  selectionAnchorRef: RefObject<ScreenAnchor>;
}) {
  const skipY = view === "plan";

  const { overallGeom, sizeGeom, spaceGeom } = useMemo(() => {
    const overall = annotations.filter((item) => item.kind === "overall");
    const sizes = annotations.filter((item) => item.kind === "size");
    const spaces = annotations.filter((item) => item.kind === "space");
    return {
      overallGeom: buildLineGeometry(overall, origin, span, skipY),
      sizeGeom: buildLineGeometry(sizes, origin, span, skipY),
      spaceGeom: buildLineGeometry(spaces, origin, span, skipY),
    };
  }, [annotations, origin, span, skipY]);

  useEffect(() => {
    return () => {
      overallGeom?.dispose();
      sizeGeom?.dispose();
      spaceGeom?.dispose();
    };
  }, [overallGeom, sizeGeom, spaceGeom]);

  const vA = useMemo(() => new Vector3(), []);
  const vB = useMemo(() => new Vector3(), []);
  const vMid = useMemo(() => new Vector3(), []);

  useFrame(({ camera, size }) => {
    const nodes = labelRefs.current;
    const cachedSizes = labelSizesRef.current;
    if (!nodes) return;

    const placed: Array<[number, number, number, number]> = [];
    const sel = selectionAnchorRef.current;
    if (sel?.visible) {
      // Reserve space around the floating SelectionTag so dimension pills never collide with it.
      placed.push([sel.x - 110, sel.y - 30, sel.x + 110, sel.y + 30]);
    }

    const pad = 4;
    const minVisibleX = 24;
    const maxVisibleX = size.width - 24;
    const minVisibleY = 20;
    const maxVisibleY = size.height - 20;

    for (const ann of annotations) {
      const el = nodes.get(ann.id);
      if (!el) continue;

      if (skipY && ann.axis === "y") {
        el.style.visibility = "hidden";
        continue;
      }

      vMid.set(origin[0] + ann.midpoint[0] / 1000, origin[1] + ann.midpoint[1] / 1000, origin[2] + ann.midpoint[2] / 1000).project(camera);
      if (vMid.z < -1 || vMid.z > 1) {
        el.style.visibility = "hidden";
        continue;
      }

      const mx = ((vMid.x + 1) / 2) * size.width;
      const my = ((1 - vMid.y) / 2) * size.height;
      if (mx < minVisibleX || mx > maxVisibleX || my < minVisibleY || my > maxVisibleY) {
        el.style.visibility = "hidden";
        continue;
      }

      vA.set(origin[0] + ann.lineA[0] / 1000, origin[1] + ann.lineA[1] / 1000, origin[2] + ann.lineA[2] / 1000).project(camera);
      vB.set(origin[0] + ann.lineB[0] / 1000, origin[1] + ann.lineB[1] / 1000, origin[2] + ann.lineB[2] / 1000).project(camera);
      const ax = ((vA.x + 1) / 2) * size.width;
      const ay = ((1 - vA.y) / 2) * size.height;
      const bx = ((vB.x + 1) / 2) * size.width;
      const by = ((1 - vB.y) / 2) * size.height;
      const projectedPx = Math.hypot(bx - ax, by - ay);
      const minLengthPx = ann.kind === "overall" ? 12 : ann.selected ? 16 : 24;
      if (projectedPx < minLengthPx) {
        el.style.visibility = "hidden";
        continue;
      }

      const dims = cachedSizes?.get(ann.id);
      const halfW = (dims ? dims[0] : 58) / 2 + pad;
      const halfH = (dims ? dims[1] : 20) / 2 + pad;
      const x1 = mx - halfW;
      const y1 = my - halfH;
      const x2 = mx + halfW;
      const y2 = my + halfH;

      let overlaps = false;
      for (let i = 0; i < placed.length; i += 1) {
        const box = placed[i];
        if (x1 < box[2] && x2 > box[0] && y1 < box[3] && y2 > box[1]) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) {
        el.style.visibility = "hidden";
        continue;
      }

      placed.push([x1, y1, x2, y2]);
      el.style.transform = `translate(${mx.toFixed(1)}px, ${my.toFixed(1)}px) translate(-50%, -50%)`;
      el.style.visibility = "visible";
    }
  });

  return (
    <group>
      <DualPassLines geometry={overallGeom} color="#0c2785" opacity={0.92} />
      <DualPassLines geometry={sizeGeom} color="#2d81ba" opacity={0.88} />
      <DualPassLines geometry={spaceGeom} color="#168058" opacity={0.88} />
    </group>
  );
}

/**
 * Plain HTML overlay positioned beside the Three.js Canvas holding the projected dimension & spacing badges.
 * Measuring badge dimensions happens once in useLayoutEffect when annotations change, keeping useFrame zero-reflow.
 */
export function ViewportAnnotationLabels({
  annotations,
  labelRefs,
  labelSizesRef,
}: {
  annotations: readonly DimensionAnnotation[];
  labelRefs: RefObject<Map<string, HTMLDivElement>>;
  labelSizesRef: RefObject<Map<string, [number, number]>>;
}) {
  useLayoutEffect(() => {
    const nodes = labelRefs.current;
    const sizes = labelSizesRef.current;
    if (!nodes || !sizes) return;
    sizes.clear();
    for (const ann of annotations) {
      const el = nodes.get(ann.id);
      if (el) sizes.set(ann.id, [el.offsetWidth || 58, el.offsetHeight || 20]);
    }
  }, [annotations, labelRefs, labelSizesRef]);

  if (annotations.length === 0) return null;

  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden select-none" aria-hidden="true">
      {annotations.map((ann) => {
        const isSpace = ann.kind === "space";
        const isOverall = ann.kind === "overall";
        const tone = isSpace
          ? ann.selected
            ? "border-success/65 bg-success-soft/95 text-success ring-1 ring-success/25"
            : "border-success/40 bg-success-soft/92 text-success"
          : isOverall
            ? "border-brand-navy/35 bg-panel/95 text-ink"
            : ann.selected
              ? "border-accent/65 bg-accent-soft/95 text-ink ring-1 ring-accent/25"
              : "border-accent/35 bg-panel/92 text-ink";

        return (
          <div
            key={ann.id}
            ref={(node) => {
              const map = labelRefs.current;
              if (!map) return;
              if (node) map.set(ann.id, node);
              else map.delete(ann.id);
            }}
            style={{ visibility: "hidden" }}
            className="absolute top-0 left-0 will-change-transform"
          >
            <div
              className={`flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px] leading-tight whitespace-nowrap shadow-soft backdrop-blur-sm ${tone}`}
            >
              {isSpace ? (
                <span className="opacity-80">{ann.axis === "y" ? "↕" : "↔"}</span>
              ) : ann.prefix && ann.prefix !== "Ø" ? (
                <span className={`text-[9px] font-semibold ${isOverall ? "text-brand-navy" : "text-accent"}`}>{ann.prefix}</span>
              ) : null}
              <span className={isOverall || ann.selected ? "font-semibold" : "font-medium"}>{ann.label}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
