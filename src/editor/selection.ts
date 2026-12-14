import { IDENTITY, invert, transformPoint } from "../core/geometry.ts";
import type { Point, Rect } from "../core/geometry.ts";
import { clampCornerRadius } from "../core/shapes.ts";
import type { FrameNode, SceneNode } from "../scene.ts";
import { getRectCorners } from "./geometry.ts";

function nodeCorners(node: SceneNode): Point[] | undefined {
  if (
    !(node.width > 0 && node.height > 0) ||
    ![node.x, node.y, node.width, node.height].every(Number.isFinite) ||
    !invert(node.transform ?? IDENTITY)
  )
    return undefined;
  const { nw, ne, se, sw } = getRectCorners(node);
  const corners = [nw, ne, se, sw];
  return corners.every(
    (point) => Number.isFinite(point.x) && Number.isFinite(point.y),
  )
    ? corners
    : undefined;
}

/** Combined logical bounds in document coordinates, independent of paint and camera. */
export function getSelectionBounds(
  nodes: readonly SceneNode[],
): Rect | undefined {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const node of nodes) {
    const corners = nodeCorners(node);
    if (!corners) continue;
    for (const point of corners) {
      left = Math.min(left, point.x);
      top = Math.min(top, point.y);
      right = Math.max(right, point.x);
      bottom = Math.max(bottom, point.y);
    }
  }
  return left === Infinity
    ? undefined
    : { x: left, y: top, width: right - left, height: bottom - top };
}

function overlapsOnAxis(
  corners: readonly Point[],
  bounds: Rect,
  axis: Point,
): boolean {
  // Work relative to the marquee origin so translation does not inflate projections.
  let minimum = Infinity,
    maximum = -Infinity;
  for (const point of corners) {
    const projection =
      (point.x - bounds.x) * axis.x + (point.y - bounds.y) * axis.y;
    minimum = Math.min(minimum, projection);
    maximum = Math.max(maximum, projection);
  }
  const x = bounds.width * axis.x;
  const y = bounds.height * axis.y;
  const marqueeMinimum = Math.min(0, x) + Math.min(0, y);
  const marqueeMaximum = Math.max(0, x) + Math.max(0, y);
  return maximum > marqueeMinimum && marqueeMaximum > minimum;
}

function side(a: Point, b: Point, point: Point): number {
  return (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
}

/** Intersect a convex marquee polygon with a node's logical shape in its local coordinates. */
function clipMarquee(polygon: Point[], node: SceneNode, zoom: number): Point[] {
  const transform = node.transform ?? IDENTITY;
  const inverse = invert(transform);
  if (!inverse || node.width <= 0 || node.height <= 0 || !polygon.length)
    return [];
  let subject = polygon.map((point) => transformPoint(inverse, point));
  const left = node.x,
    top = node.y,
    right = left + node.width,
    bottom = top + node.height;
  const radius =
    node.type === "frame" && node.clipContent
      ? clampCornerRadius(node.width, node.height, node.cornerRadius ?? 0)
      : 0;
  let outline = [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
  if (radius > 0) {
    // Chords inscribe the true clip. Aim for under 0.1 screen pixel of deviation,
    // with bounded work even for a transformed frame far larger than the canvas.
    const screenRadius =
      radius *
      zoom *
      Math.hypot(transform.a, transform.b, transform.c, transform.d);
    const steps = Math.min(
      128,
      Math.max(
        1,
        Math.ceil(Math.PI / 4 / Math.acos(Math.max(0, 1 - 0.1 / screenRadius))),
      ),
    );
    const centers = [
      [left + radius, top + radius],
      [right - radius, top + radius],
      [right - radius, bottom - radius],
      [left + radius, bottom - radius],
    ];
    outline = [];
    centers.forEach(([x, y], corner) => {
      for (let i = 0; i <= steps; i++) {
        const angle = ((corner + 2 + i / steps) * Math.PI) / 2;
        const cardinal = i === 0 || i === steps;
        const dx = cardinal ? Math.round(Math.cos(angle)) : Math.cos(angle);
        const dy = cardinal ? Math.round(Math.sin(angle)) : Math.sin(angle);
        outline.push({ x: x + radius * dx, y: y + radius * dy });
      }
    });
  }
  for (let i = 0; i < outline.length && subject.length; i++) {
    const a = outline[i],
      b = outline[(i + 1) % outline.length];
    const next: Point[] = [];
    let previous = subject[subject.length - 1],
      previousSide = side(a, b, previous);
    for (const point of subject) {
      const distance = side(a, b, point);
      if (distance < 0 !== previousSide < 0) {
        const t = previousSide / (previousSide - distance);
        next.push({
          x: previous.x + t * (point.x - previous.x),
          y: previous.y + t * (point.y - previous.y),
        });
      }
      if (distance >= 0) next.push(point);
      previous = point;
      previousSide = distance;
    }
    subject = next;
  }
  // Single-point and edge-only contacts have zero area.
  if (
    !subject.some(
      (p, i) => i >= 2 && Math.abs(side(subject[0], subject[i - 1], p)) > 0,
    )
  )
    return [];
  return subject.map((point) => transformPoint(transform, point));
}

/** Intersect siblings' logical bounds with the visible part of the marquee, in painter order. */
export function selectNodesInMarquee(
  nodes: readonly SceneNode[],
  bounds: Rect,
  clipFrames: readonly FrameNode[] = [],
  zoom = 1,
): string[] {
  if (
    !(bounds.width > 0 && bounds.height > 0) ||
    ![
      bounds.x,
      bounds.y,
      bounds.width,
      bounds.height,
      bounds.x + bounds.width,
      bounds.y + bounds.height,
    ].every(Number.isFinite)
  )
    return [];
  let visible = [
    { x: bounds.x, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    { x: bounds.x, y: bounds.y + bounds.height },
  ];
  for (const frame of clipFrames) {
    visible = clipMarquee(visible, frame, zoom);
    if (!visible.length) return [];
  }
  return nodes
    .filter((node) => {
      const corners = nodeCorners(node);
      if (!corners) return false;
      if (clipFrames.length || (node.type === "frame" && node.clipContent)) {
        return clipMarquee(visible, node, zoom).length > 0;
      }
      const { a, b, c, d } = node.transform ?? IDENTITY;
      // Separating axes: two marquee normals plus the two transformed rectangle normals.
      // Use matrix columns rather than subtracting world corners to retain small edge directions.
      const axes = [
        { x: 1, y: 0 },
        { x: 0, y: 1 },
        { x: -b, y: a },
        { x: -d, y: c },
      ];
      return axes.every((axis) => {
        const magnitude = Math.max(Math.abs(axis.x), Math.abs(axis.y));
        return overlapsOnAxis(corners, bounds, {
          x: axis.x / magnitude,
          y: axis.y / magnitude,
        });
      });
    })
    .map((node) => node.id);
}
