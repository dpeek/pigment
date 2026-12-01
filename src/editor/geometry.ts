import {
  IDENTITY, compose, invert, rotation, scaling, transformPoint, translation,
} from '../core/geometry.ts';
import type { Point } from '../core/geometry.ts';
import type { Paint } from '../core/paint.ts';
import type { RectNode } from '../scene.ts';

export type Corner = 'nw' | 'ne' | 'se' | 'sw';
export type Edge = 'n' | 'e' | 's' | 'w';

export const RESIZE_HIT_RADIUS = 12;
export const ROTATE_HIT_RADIUS = 24;
export const EDGE_HIT_RADIUS = 6;
export type CornerHandle = { kind: 'resize' | 'rotate'; corner: Corner };

const CORNERS: Corner[] = ['nw', 'ne', 'se', 'sw'];
const EDGES: Edge[] = ['n', 'e', 's', 'w'];
const EDGE_CORNERS: Record<Edge, [Corner, Corner]> = {
  n: ['nw', 'ne'], e: ['ne', 'se'], s: ['se', 'sw'], w: ['sw', 'nw'],
};
const OPPOSITE: Record<Corner, Corner> = { nw: 'se', ne: 'sw', se: 'nw', sw: 'ne' };
const MIN_EDGE_LENGTH = 8;

function localCorners(node: RectNode): Record<Corner, Point> {
  return {
    nw: { x: node.x, y: node.y },
    ne: { x: node.x + node.width, y: node.y },
    se: { x: node.x + node.width, y: node.y + node.height },
    sw: { x: node.x, y: node.y + node.height },
  };
}

/** Logical bounds, without the renderer's antialiasing padding. */
export function getRectCorners(node: RectNode): Record<Corner, Point> {
  const corners = localCorners(node);
  const transform = node.transform ?? IDENTITY;
  return {
    nw: transformPoint(transform, corners.nw),
    ne: transformPoint(transform, corners.ne),
    se: transformPoint(transform, corners.se),
    sw: transformPoint(transform, corners.sw),
  };
}

export function getRectCenter(node: RectNode): Point {
  return transformPoint(node.transform ?? IDENTITY, {
    x: node.x + node.width / 2,
    y: node.y + node.height / 2,
  });
}

/** Midpoints of the logical edges, transformed into document coordinates. */
export function getRectEdgeCenters(node: RectNode): Record<Edge, Point> {
  const transform = node.transform ?? IDENTITY;
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  return {
    n: transformPoint(transform, { x: cx, y: node.y }),
    e: transformPoint(transform, { x: node.x + node.width, y: cy }),
    s: transformPoint(transform, { x: cx, y: node.y + node.height }),
    w: transformPoint(transform, { x: node.x, y: cy }),
  };
}

/** Exact unoriented resize axis in clockwise degrees, independent of translation. */
export function getResizeAngle(node: RectNode, handle: Corner | Edge): number {
  if (!(node.width > 0 && node.height > 0)
    || !Number.isFinite(node.width) || !Number.isFinite(node.height)) return 0;
  const { a, b, c, d } = node.transform ?? IDENTITY;
  let dx: number;
  let dy: number;
  if (handle === 'e' || handle === 'w') {
    dx = a;
    dy = b;
  } else if (handle === 'n' || handle === 's') {
    dx = c;
    dy = d;
  } else {
    // Opposite corners share an unoriented diagonal. Using only the linear
    // transform avoids losing precision when the shape is far from the origin.
    const height = handle === 'nw' || handle === 'se' ? node.height : -node.height;
    dx = a * node.width + c * height;
    dy = b * node.width + d * height;
  }
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return 0;
  return ((Math.atan2(dy, dx) * 180 / Math.PI) % 180 + 180) % 180;
}

/**
 * Test document-space corners with a screen-pixel radius. Resize has the inner
 * disk; rotation occupies the surrounding ring. The camera's uniform scale
 * keeps both radii fixed through changes in geometry, orientation, and zoom.
 */
export function pickCornerHandle(node: RectNode, scenePoint: Point, screenScale = 1): CornerHandle | undefined {
  if (!(node.width > 0 && node.height > 0)
    || !Number.isFinite(screenScale) || screenScale <= 0
    || !Number.isFinite(scenePoint.x) || !Number.isFinite(scenePoint.y)
    || !invert(node.transform ?? IDENTITY)) return undefined;
  const corners = getRectCorners(node);
  let nearest: Corner | undefined;
  let nearestDistance = Infinity;
  for (const corner of CORNERS) {
    const point = corners[corner];
    const distance = Math.hypot(scenePoint.x - point.x, scenePoint.y - point.y) * screenScale;
    // Strict comparison preserves nw/ne/se/sw priority for exact ties.
    if (distance < nearestDistance) {
      nearest = corner;
      nearestDistance = distance;
    }
  }
  if (!nearest || nearestDistance > ROTATE_HIT_RADIUS) return undefined;
  return { kind: nearestDistance <= RESIZE_HIT_RADIUS ? 'resize' : 'rotate', corner: nearest };
}

/** Full edge segments get a fixed screen-space band outside the corner controls. */
export function pickResizeEdge(node: RectNode, scenePoint: Point, screenScale = 1): Edge | undefined {
  if (!(node.width > 0 && node.height > 0)
    || ![node.x, node.y, node.width, node.height, scenePoint.x, scenePoint.y, screenScale].every(Number.isFinite)
    || screenScale <= 0 || !invert(node.transform ?? IDENTITY)
    || pickCornerHandle(node, scenePoint, screenScale)) return undefined;
  const corners = getRectCorners(node);
  let nearest: Edge | undefined;
  let nearestDistance = Infinity;
  for (const edge of EDGES) {
    const [a, b] = EDGE_CORNERS[edge].map((corner) => corners[corner]);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (!Number.isFinite(length) || length === 0) continue;
    const ux = dx / length;
    const uy = dy / length;
    const along = Math.max(0, Math.min(length, (scenePoint.x - a.x) * ux + (scenePoint.y - a.y) * uy));
    const distance = Math.hypot(scenePoint.x - a.x - along * ux, scenePoint.y - a.y - along * uy) * screenScale;
    // Strict comparison gives n/e/s/w a stable tie order for thin rectangles.
    if (distance < nearestDistance) {
      nearest = edge;
      nearestDistance = distance;
    }
  }
  return nearestDistance <= EDGE_HIT_RADIUS ? nearest : undefined;
}

/** Hit the full transformed rectangle bounds, independent of its visible paint. */
export function hitTestNode(node: RectNode, scenePoint: Point): boolean {
  if (!(node.width > 0 && node.height > 0)
    || !Number.isFinite(scenePoint.x) || !Number.isFinite(scenePoint.y)) return false;
  const inverse = invert(node.transform ?? IDENTITY);
  if (!inverse) return false;
  const local = transformPoint(inverse, scenePoint);
  // Include boundary points despite roundoff from the inverse transform.
  const tolerance = 16 * Number.EPSILON * Math.max(
    1, Math.abs(local.x), Math.abs(local.y), Math.abs(node.x), Math.abs(node.y), node.width, node.height,
  );
  return Number.isFinite(tolerance)
    && local.x >= node.x - tolerance && local.x <= node.x + node.width + tolerance
    && local.y >= node.y - tolerance && local.y <= node.y + node.height + tolerance;
}

/** Later scene children paint on top and get the first opportunity to be selected. */
export function pickNode(nodes: readonly RectNode[], point: Point): RectNode | undefined {
  for (let index = nodes.length - 1; index >= 0; index--) {
    if (hitTestNode(nodes[index], point)) return nodes[index];
  }
  return undefined;
}

export function translateNode(node: RectNode, delta: Point): RectNode {
  return {
    ...node,
    transform: compose(translation(delta.x, delta.y), node.transform ?? IDENTITY),
  };
}

/**
 * Scale about the opposite corner using the gesture's original node. Paint,
 * stroke widths, and radii scale with the transform; local geometry is unchanged.
 * Positive factors prevent corner inversion, with an eight-CSS-pixel minimum edge.
 */
export function scaleNode(
  node: RectNode,
  corner: Corner,
  scenePoint: Point,
  lockAspect = false,
): RectNode {
  const transform = node.transform ?? IDENTITY;
  const inverse = invert(transform);
  const metrics = getNodeMetrics(node);
  if (!inverse || metrics.width <= 0 || metrics.height <= 0
    || !Number.isFinite(scenePoint.x) || !Number.isFinite(scenePoint.y)) return node;
  const corners = localCorners(node);
  const anchor = corners[OPPOSITE[corner]];
  const dragged = corners[corner];
  const point = transformPoint(inverse, scenePoint);
  let sx = (point.x - anchor.x) / (dragged.x - anchor.x);
  let sy = (point.y - anchor.y) / (dragged.y - anchor.y);
  if (lockAspect) {
    // Project onto the original screen-space diagonal for the closest uniform
    // scaling, including when the original transform contains shear.
    const start = transformPoint(transform, dragged);
    const fixed = transformPoint(transform, anchor);
    const dx = start.x - fixed.x;
    const dy = start.y - fixed.y;
    const projected = ((scenePoint.x - fixed.x) * dx + (scenePoint.y - fixed.y) * dy)
      / (dx * dx + dy * dy);
    sx = sy = Math.max(projected, MIN_EDGE_LENGTH / Math.min(metrics.width, metrics.height));
  } else {
    sx = Math.max(sx, MIN_EDGE_LENGTH / metrics.width);
    sy = Math.max(sy, MIN_EDGE_LENGTH / metrics.height);
  }
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return node;
  const localScale = compose(
    translation(anchor.x, anchor.y),
    compose(scaling(sx, sy), translation(-anchor.x, -anchor.y)),
  );
  return { ...node, transform: compose(transform, localScale) };
}

/** The editor keeps gradient endpoints at the same proportional shape positions. */
function resizePaint(paint: Paint, sx: number, sy: number): Paint {
  if (paint.type === 'solid') return paint;
  return {
    ...paint,
    start: { x: paint.start.x * sx, y: paint.start.y * sy },
    end: { x: paint.end.x * sx, y: paint.end.y * sy },
  };
}

/** Resize local dimensions without moving the origin or stretching borders/radii. */
export function resizeNodeGeometry(node: RectNode, width: number, height: number): RectNode {
  if (![node.width, node.height, width, height].every((value) => Number.isFinite(value) && value > 0)) return node;
  if (width === node.width && height === node.height) return node;
  const sx = width / node.width;
  const sy = height / node.height;
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return node;
  const resized: RectNode = { ...node, width, height };
  if (node.fill) resized.fill = resizePaint(node.fill, sx, sy);
  if (node.stroke?.paint.type === 'linear-gradient') {
    resized.stroke = { ...node.stroke, paint: resizePaint(node.stroke.paint, sx, sy) };
  }
  if (node.fillAlternate) resized.fillAlternate = resizePaint(node.fillAlternate, sx, sy);
  if (node.strokeAlternate) resized.strokeAlternate = resizePaint(node.strokeAlternate, sx, sy);
  return resized;
}

/**
 * Change local geometry around the opposite corner, leaving the existing affine
 * transform, corner radius, and stroke width intact. Gradient coordinates follow
 * the new dimensions. Evaluate each drag against its original node to avoid drift.
 * The minimum edge length is in document units; pass a screen minimum / camera zoom.
 * Existing shorter edges retain their starting minimum so precise typed sizes do
 * not jump larger when a handle drag begins.
 */
export function resizeNode(
  node: RectNode,
  corner: Corner,
  scenePoint: Point,
  lockAspect = false,
  minimumEdgeLength = MIN_EDGE_LENGTH,
): RectNode {
  const transform = node.transform ?? IDENTITY;
  const inverse = invert(transform);
  const metrics = getNodeMetrics(node);
  if (!inverse || metrics.width <= 0 || metrics.height <= 0
    || !Number.isFinite(minimumEdgeLength) || minimumEdgeLength <= 0
    || !Number.isFinite(scenePoint.x) || !Number.isFinite(scenePoint.y)) return node;
  const corners = localCorners(node);
  const anchor = corners[OPPOSITE[corner]];
  const dragged = corners[corner];
  const start = transformPoint(transform, dragged);
  if (scenePoint.x === start.x && scenePoint.y === start.y) return node;
  const point = transformPoint(inverse, scenePoint);
  let sx = (point.x - anchor.x) / (dragged.x - anchor.x);
  let sy = (point.y - anchor.y) / (dragged.y - anchor.y);
  const minimumWidthScale = Math.min(minimumEdgeLength, metrics.width) / metrics.width;
  const minimumHeightScale = Math.min(minimumEdgeLength, metrics.height) / metrics.height;
  if (lockAspect) {
    const fixed = transformPoint(transform, anchor);
    const dx = start.x - fixed.x;
    const dy = start.y - fixed.y;
    const projected = ((scenePoint.x - fixed.x) * dx + (scenePoint.y - fixed.y) * dy)
      / (dx * dx + dy * dy);
    sx = sy = Math.max(projected, minimumWidthScale, minimumHeightScale);
  } else {
    sx = Math.max(sx, minimumWidthScale);
    sy = Math.max(sy, minimumHeightScale);
  }
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return node;
  const width = node.width * sx;
  const height = node.height * sy;
  return {
    ...resizeNodeGeometry(node, width, height),
    x: corner === 'nw' || corner === 'sw' ? anchor.x - width : anchor.x,
    y: corner === 'nw' || corner === 'ne' ? anchor.y - height : anchor.y,
  };
}

/** Resize one local axis, keeping the entire opposite edge fixed in the scene. */
export function resizeNodeEdge(
  node: RectNode, edge: Edge, scenePoint: Point, minimumEdgeLength = MIN_EDGE_LENGTH,
): RectNode {
  const transform = node.transform ?? IDENTITY;
  const inverse = invert(transform);
  if (!inverse || node.width <= 0 || node.height <= 0 || minimumEdgeLength <= 0
    || ![node.x, node.y, node.width, node.height, scenePoint.x, scenePoint.y, minimumEdgeLength].every(Number.isFinite)) return node;
  const start = getRectEdgeCenters(node)[edge];
  if (scenePoint.x === start.x && scenePoint.y === start.y) return node;
  const point = transformPoint(inverse, scenePoint);
  const horizontal = edge === 'e' || edge === 'w';
  const axisScale = horizontal ? Math.hypot(transform.a, transform.b) : Math.hypot(transform.c, transform.d);
  if (!Number.isFinite(axisScale) || axisScale === 0) return node;
  const minimum = Math.min(horizontal ? node.width : node.height, minimumEdgeLength / axisScale);
  const width = horizontal ? Math.max(minimum, edge === 'e' ? point.x - node.x : node.x + node.width - point.x) : node.width;
  const height = horizontal ? node.height : Math.max(minimum, edge === 's' ? point.y - node.y : node.y + node.height - point.y);
  if (!Number.isFinite(width) || !Number.isFinite(height) || (width === node.width && height === node.height)) return node;
  return {
    ...resizeNodeGeometry(node, width, height),
    x: edge === 'w' ? node.x + node.width - width : node.x,
    y: edge === 'n' ? node.y + node.height - height : node.y,
  };
}

/** Rotate around the transformed center, optionally snapping the final x-axis angle. */
export function rotateNode(
  node: RectNode,
  startScenePoint: Point,
  currentScenePoint: Point,
  snap = false,
): RectNode {
  const transform = node.transform ?? IDENTITY;
  if (!invert(transform)) return node;
  const center = getRectCenter(node);
  const start = { x: startScenePoint.x - center.x, y: startScenePoint.y - center.y };
  const current = { x: currentScenePoint.x - center.x, y: currentScenePoint.y - center.y };
  if (Math.hypot(start.x, start.y) === 0 || Math.hypot(current.x, current.y) === 0) return node;
  let angle = Math.atan2(current.y, current.x) - Math.atan2(start.y, start.x);
  if (snap) {
    const originalAngle = Math.atan2(transform.b, transform.a);
    const step = Math.PI / 12;
    angle = Math.round((originalAngle + angle) / step) * step - originalAngle;
  }
  return rotateNodeByAngle(node, angle);
}

/** Set the clockwise x-axis angle in degrees, preserving scale, shear and center. */
export function setNodeRotation(node: RectNode, degrees: number): RectNode {
  if (!Number.isFinite(degrees)) return node;
  const difference = degrees - getNodeMetrics(node).rotation;
  const angle = ((difference % 360) + 540) % 360 - 180;
  // Equivalent full turns are no-ops even after atan2's rounding of the matrix.
  if (Math.abs(angle) < 1e-10) return node;
  return rotateNodeByAngle(node, angle * Math.PI / 180);
}

function rotateNodeByAngle(node: RectNode, angle: number): RectNode {
  const transform = node.transform ?? IDENTITY;
  if (!Number.isFinite(angle) || angle === 0 || !invert(transform)) return node;
  const center = getRectCenter(node);
  const pivotRotation = compose(
    translation(center.x, center.y),
    compose(rotation(angle), translation(-center.x, -center.y)),
  );
  return { ...node, transform: compose(pivotRotation, transform) };
}

/** Rendered local-edge lengths and clockwise x-axis angle in degrees. */
export function getNodeMetrics(node: RectNode): { width: number; height: number; rotation: number } {
  const transform = node.transform ?? IDENTITY;
  return {
    width: node.width * Math.hypot(transform.a, transform.b),
    height: node.height * Math.hypot(transform.c, transform.d),
    rotation: Math.atan2(transform.b, transform.a) * 180 / Math.PI,
  };
}
