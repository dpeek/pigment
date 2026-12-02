import { IDENTITY, invert } from '../core/geometry.ts';
import type { Point, Rect } from '../core/geometry.ts';
import type { SceneNode } from '../scene.ts';
import { getRectCorners } from './geometry.ts';

function nodeCorners(node: SceneNode): Point[] | undefined {
  if (!(node.width > 0 && node.height > 0)
    || ![node.x, node.y, node.width, node.height].every(Number.isFinite)
    || !invert(node.transform ?? IDENTITY)) return undefined;
  const { nw, ne, se, sw } = getRectCorners(node);
  const corners = [nw, ne, se, sw];
  return corners.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
    ? corners : undefined;
}

/** Combined logical bounds in document coordinates, independent of paint and camera. */
export function getSelectionBounds(nodes: readonly SceneNode[]): Rect | undefined {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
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
  return left === Infinity ? undefined : { x: left, y: top, width: right - left, height: bottom - top };
}

function overlapsOnAxis(corners: readonly Point[], bounds: Rect, axis: Point): boolean {
  // Work relative to the marquee origin so translation does not inflate projections.
  let minimum = Infinity, maximum = -Infinity;
  for (const point of corners) {
    const projection = (point.x - bounds.x) * axis.x + (point.y - bounds.y) * axis.y;
    minimum = Math.min(minimum, projection);
    maximum = Math.max(maximum, projection);
  }
  const x = bounds.width * axis.x;
  const y = bounds.height * axis.y;
  const marqueeMinimum = Math.min(0, x) + Math.min(0, y);
  const marqueeMaximum = Math.max(0, x) + Math.max(0, y);
  return maximum > marqueeMinimum && marqueeMaximum > minimum;
}

/** Intersect logical transformed rectangles, including unpainted interiors, in painter order. */
export function selectNodesInMarquee(nodes: readonly SceneNode[], bounds: Rect): string[] {
  if (!(bounds.width > 0 && bounds.height > 0)
    || ![bounds.x, bounds.y, bounds.width, bounds.height, bounds.x + bounds.width, bounds.y + bounds.height]
      .every(Number.isFinite)) return [];
  return nodes.filter((node) => {
    const corners = nodeCorners(node);
    if (!corners) return false;
    const { a, b, c, d } = node.transform ?? IDENTITY;
    // Separating axes: two marquee normals plus the two transformed rectangle normals.
    // Use matrix columns rather than subtracting world corners to retain small edge directions.
    const axes = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -b, y: a }, { x: -d, y: c }];
    return axes.every((axis) => {
      const magnitude = Math.max(Math.abs(axis.x), Math.abs(axis.y));
      return overlapsOnAxis(corners, bounds, { x: axis.x / magnitude, y: axis.y / magnitude });
    });
  }).map((node) => node.id);
}
