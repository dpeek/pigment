import { IDENTITY, invert, transformPoint } from "../core/geometry.ts";
import type { Point, Rect } from "../core/geometry.ts";
import { SNAP_DISTANCE, SNAP_REACH } from "../core/snapping.ts";
import type { SnapGuide } from "../core/snapping.ts";
import type { SceneNode } from "../scene.ts";
import {
  getRectCorners,
  getRectEdgeCenters,
  resizeNode,
  resizeNodeEdge,
} from "./geometry.ts";
import type { Corner, Edge } from "./geometry.ts";
import { getSelectionBounds } from "./selection.ts";

type Axis = "x" | "y";
type Candidate = {
  axis: Axis;
  position: number;
  feature: number;
  correction: Point;
  distance: number;
  gap: number;
  target: Rect;
};
const EPSILON = 1e-7;
const OPPOSITE: Record<Corner, Corner> = {
  nw: "se",
  ne: "sw",
  se: "nw",
  sw: "ne",
};
const OPPOSITE_EDGE: Record<Edge, Edge> = { n: "s", e: "w", s: "n", w: "e" };
const EDGE_CORNERS: Record<Edge, [Corner, Corner]> = {
  n: ["nw", "ne"],
  e: ["ne", "se"],
  s: ["sw", "se"],
  w: ["nw", "sw"],
};
const isEdge = (handle: Corner | Edge): handle is Edge => handle.length === 1;

function validBounds(bounds: Rect | undefined): bounds is Rect {
  return (
    !!bounds &&
    bounds.width > 0 &&
    bounds.height > 0 &&
    [
      bounds.x,
      bounds.y,
      bounds.width,
      bounds.height,
      bounds.x + bounds.width,
      bounds.y + bounds.height,
    ].every(Number.isFinite)
  );
}

function features(node: SceneNode, handle: Corner | Edge): Point[] {
  const corners = getRectCorners(node);
  return isEdge(handle)
    ? [
        corners[EDGE_CORNERS[handle][0]],
        getRectEdgeCenters(node)[handle],
        corners[EDGE_CORNERS[handle][1]],
      ]
    : [corners[handle]];
}

function interval(bounds: Rect, axis: Axis): [number, number] {
  return [
    bounds[axis],
    bounds[axis] + (axis === "x" ? bounds.width : bounds.height),
  ];
}

function gapBetween(a: Rect, b: Rect, axis: Axis): number {
  const [a0, a1] = interval(a, axis),
    [b0, b1] = interval(b, axis);
  return Math.max(0, a0 - b1, b0 - a1);
}

function compare(a: Candidate, b: Candidate): number {
  return (
    a.distance - b.distance ||
    a.gap - b.gap ||
    a.axis.localeCompare(b.axis) ||
    a.position - b.position ||
    a.feature - b.feature ||
    a.target.x - b.target.x ||
    a.target.y - b.target.y ||
    a.target.width - b.target.width ||
    a.target.height - b.target.height
  );
}

/** Snap moving resize features while preserving the handle's allowed degrees of freedom. */
export function snapResize(
  original: SceneNode,
  handle: Corner | Edge,
  scenePoint: Point,
  targets: readonly Rect[],
  zoom: number,
  lockAspect = false,
  minimumEdgeLength = 8 / zoom,
): { node: SceneNode; guides: SnapGuide[] } {
  const resize = (point: Point) =>
    isEdge(handle)
      ? resizeNodeEdge(original, handle, point, minimumEdgeLength)
      : resizeNode(original, handle, point, lockAspect, minimumEdgeLength);
  const baseline = resize(scenePoint);
  const unchanged = () => ({ node: baseline, guides: [] });
  const bounds = getSelectionBounds([baseline]);
  const transform = original.transform ?? IDENTITY;
  const inverse = invert(transform);
  if (
    !inverse ||
    !validBounds(bounds) ||
    !validBounds(getSelectionBounds([original])) ||
    ![scenePoint.x, scenePoint.y, zoom, minimumEdgeLength].every(
      Number.isFinite,
    ) ||
    zoom <= 0 ||
    minimumEdgeLength <= 0
  )
    return unchanged();
  const threshold = SNAP_DISTANCE / zoom,
    reach = SNAP_REACH / zoom;
  if (![threshold, reach].every(Number.isFinite)) return unchanged();

  // Project the raw input onto the handle's permitted motion BEFORE minimum-size
  // clamping. A pointer far past the fixed edge must not attract a clamped handle.
  let point = scenePoint;
  let direction: Point | undefined;
  if (isEdge(handle)) {
    const local = transformPoint(inverse, scenePoint);
    const horizontal = handle === "e" || handle === "w";
    point = transformPoint(transform, {
      x: horizontal ? local.x : baseline.x + baseline.width / 2,
      y: horizontal ? baseline.y + baseline.height / 2 : local.y,
    });
    direction = horizontal
      ? { x: transform.a, y: transform.b }
      : { x: transform.c, y: transform.d };
  } else if (lockAspect || original.type === "icon") {
    const corners = getRectCorners(original);
    const anchor = corners[OPPOSITE[handle]];
    direction = {
      x: corners[handle].x - anchor.x,
      y: corners[handle].y - anchor.y,
    };
    const length = Math.hypot(direction.x, direction.y);
    if (!Number.isFinite(length) || length === 0) return unchanged();
    direction = { x: direction.x / length, y: direction.y / length };
    const distance =
      (scenePoint.x - anchor.x) * direction.x +
      (scenePoint.y - anchor.y) * direction.y;
    point = {
      x: anchor.x + direction.x * distance,
      y: anchor.y + direction.y * distance,
    };
  }
  if (direction) {
    const length = Math.hypot(direction.x, direction.y);
    if (!Number.isFinite(length) || length === 0) return unchanged();
    direction = { x: direction.x / length, y: direction.y / length };
  }
  if (![point.x, point.y].every(Number.isFinite)) return unchanged();

  const baselineFeatures = features(baseline, handle);
  const baselinePoint = baselineFeatures[isEdge(handle) ? 1 : 0];
  const dx = point.x - baselinePoint.x,
    dy = point.y - baselinePoint.y;
  // Scaling a square about the opposite midpoint moves the edge's endpoints
  // diagonally. Each endpoint can therefore snap on either scene axis.
  const anchor =
    original.type === "icon" && isEdge(handle)
      ? getRectEdgeCenters(original)[OPPOSITE_EDGE[handle]]
      : undefined;
  const span =
    anchor && direction
      ? (baselinePoint.x - anchor.x) * direction.x +
        (baselinePoint.y - anchor.y) * direction.y
      : 0;
  const moving = baselineFeatures.map((feature) => {
    if (!anchor || !direction || !span)
      return { x: feature.x + dx, y: feature.y + dy, motion: direction };
    const motion = {
      x: (feature.x - anchor.x) / span,
      y: (feature.y - anchor.y) / span,
    };
    const distance = dx * direction.x + dy * direction.y;
    return {
      x: feature.x + motion.x * distance,
      y: feature.y + motion.y * distance,
      motion,
    };
  });
  const candidates: Candidate[] = [];
  for (const target of targets) {
    if (!validBounds(target)) continue;
    for (const axis of ["x", "y"] as const) {
      const orthogonal = axis === "x" ? "y" : "x";
      const gap = gapBetween(bounds, target, orthogonal);
      if (gap > reach) continue;
      const [start, end] = interval(target, axis);
      for (const position of [start, start + (end - start) / 2, end]) {
        moving.forEach((feature, index) => {
          if (feature.motion && Math.abs(feature.motion[axis]) < 1e-12) return;
          const difference = position - feature[axis];
          const distance = feature.motion
            ? difference / feature.motion[axis]
            : difference;
          if (!Number.isFinite(distance) || Math.abs(distance) > threshold)
            return;
          const correction = direction
            ? { x: direction.x * distance, y: direction.y * distance }
            : {
                x: axis === "x" ? distance : 0,
                y: axis === "y" ? distance : 0,
              };
          candidates.push({
            axis,
            position,
            feature: index,
            correction,
            distance: Math.abs(distance),
            gap,
            target,
          });
        });
      }
    }
  }
  candidates.sort(compare);
  const matches = (node: SceneNode, candidate: Candidate) => {
    const value = features(node, handle)[candidate.feature][candidate.axis];
    return (
      Number.isFinite(value) &&
      Math.abs(value - candidate.position) <= EPSILON / zoom
    );
  };
  const propose = (choices: readonly Candidate[]): SceneNode | undefined => {
    const correction = choices.reduce(
      (sum, candidate) => ({
        x: sum.x + candidate.correction.x,
        y: sum.y + candidate.correction.y,
      }),
      { x: 0, y: 0 },
    );
    const next = resize({
      x: point.x + correction.x,
      y: point.y + correction.y,
    });
    if (
      !validBounds(getSelectionBounds([next])) ||
      !choices.every((candidate) => matches(next, candidate))
    )
      return undefined;
    if (direction) {
      const actual = features(next, handle)[isEdge(handle) ? 1 : 0];
      if (
        Math.hypot(actual.x - point.x, actual.y - point.y) >
        threshold + EPSILON / zoom
      )
        return undefined;
    }
    return next;
  };

  let node: SceneNode | undefined;
  // Free corners can satisfy one line on each axis. Try the nearest pair, then
  // feasible individual lines; one bad min-size constraint cannot veto the other.
  const nearestX = candidates.find((candidate) => candidate.axis === "x");
  const nearestY = candidates.find((candidate) => candidate.axis === "y");
  if (!direction && nearestX && nearestY) node = propose([nearestX, nearestY]);
  if (!node) {
    for (const candidate of candidates) {
      node = propose([candidate]);
      if (!node) continue;
      if (!direction) {
        for (const other of candidates) {
          if (other.axis === candidate.axis) continue;
          const combined = propose([candidate, other]);
          if (combined) {
            node = combined;
            break;
          }
        }
      }
      break;
    }
  }
  if (!node && !direction && nearestX && nearestY) {
    // Rotation/shear can couple both minimum-size constraints: two corrections
    // may be feasible even when neither works alone. Only this exceptional case
    // needs a pair search, and repeated target coordinates share one proposal.
    const distinct = (axis: Axis) => [
      ...new Map(
        candidates
          .filter((candidate) => candidate.axis === axis)
          .map((candidate) => [candidate.position, candidate]),
      ).values(),
    ];
    const xs = distinct("x"),
      ys = distinct("y");
    pairs: for (const x of xs) {
      for (const y of ys) {
        node = propose([x, y]);
        if (node) break pairs;
      }
    }
  }
  if (!node) return unchanged();

  const finalBounds = getSelectionBounds([node])!;
  const guides: SnapGuide[] = [];
  for (const axis of ["x", "y"] as const) {
    const orthogonal = axis === "x" ? "y" : "x";
    const aligned = candidates.filter(
      (candidate) =>
        candidate.axis === axis &&
        matches(node!, candidate) &&
        gapBetween(finalBounds, candidate.target, orthogonal) <= reach,
    );
    const winner = aligned[0];
    if (!winner) continue;
    const [start, end] = interval(finalBounds, orthogonal);
    const guide = { axis, position: winner.position, start, end };
    for (const candidate of aligned) {
      if (candidate.position !== winner.position) continue;
      const [targetStart, targetEnd] = interval(candidate.target, orthogonal);
      guide.start = Math.min(guide.start, targetStart);
      guide.end = Math.max(guide.end, targetEnd);
    }
    guides.push(guide);
  }
  return { node, guides };
}
