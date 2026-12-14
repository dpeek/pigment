import type { Point, Rect } from "./geometry.ts";
import { isValidVectorGraphic } from "./path.ts";
import type { Path, PathStroke, VectorGraphic } from "./path.ts";

/** A quadratic in source coordinates: start, control, end. */
export type SlugCurve = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
];
export type PreparedSlugPath = {
  curves: SlugCurve[];
  bounds: Rect;
  fillRule: "nonzero" | "evenodd";
};

const MAX_COMMANDS = 65_536;
const MAX_CURVES = 65_536;
const MAX_DEPTH = 24;
const DEFAULT_TOLERANCE = 0.01;
const SAME = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const midpoint = (a: Point, b: Point): Point => ({
  x: a.x / 2 + b.x / 2,
  y: a.y / 2 + b.y / 2,
});
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;

function checkTolerance(tolerance: number): void {
  if (!(tolerance > 0) || !Number.isFinite(tolerance))
    throw new RangeError("Slug tolerance must be positive and finite.");
}

function checkPath(path: Path, fillRule: "nonzero" | "evenodd"): void {
  if (
    path.length > MAX_COMMANDS ||
    !isValidVectorGraphic({
      viewBox: { x: 0, y: 0, width: 1, height: 1 },
      shapes: [{ path, fill: fillRule }],
    })
  )
    throw new RangeError("Invalid or excessively complex Slug path.");
}

/** Source geometry is never rounded, perturbed or pruned using font-unit thresholds. */
class Curves {
  readonly values: SlugCurve[] = [];

  add(curve: SlugCurve): void {
    if (!curve.every(Number.isFinite))
      throw new RangeError(
        "Slug geometry exceeded the finite coordinate range.",
      );
    if (this.values.length >= MAX_CURVES)
      throw new RangeError("Slug path exceeded the curve budget.");
    // A zero-length quadratic with displaced control still describes a real curve.
    if (
      curve[0] === curve[2] &&
      curve[2] === curve[4] &&
      curve[1] === curve[3] &&
      curve[3] === curve[5]
    )
      return;
    this.values.push(curve);
  }

  line(a: Point, b: Point): void {
    if (SAME(a, b)) return;
    // The reference Slug implementation recommends repeating the second endpoint.
    this.add([a.x, a.y, b.x, b.y, b.x, b.y]);
  }

  finish(fillRule: "nonzero" | "evenodd"): PreparedSlugPath | null {
    if (!this.values.length) return null;
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity;
    for (const q of this.values) {
      left = Math.min(left, q[0], q[4]);
      right = Math.max(right, q[0], q[4]);
      top = Math.min(top, q[1], q[5]);
      bottom = Math.max(bottom, q[1], q[5]);
      for (let axis = 0; axis < 2; axis++) {
        const denominator = q[axis] - 2 * q[axis + 2] + q[axis + 4];
        if (denominator === 0) continue;
        const t = (q[axis] - q[axis + 2]) / denominator;
        if (t > 0 && t < 1) {
          const u = 1 - t;
          const value =
            u * u * q[axis] + 2 * u * t * q[axis + 2] + t * t * q[axis + 4];
          if (axis === 0) {
            left = Math.min(left, value);
            right = Math.max(right, value);
          } else {
            top = Math.min(top, value);
            bottom = Math.max(bottom, value);
          }
        }
      }
    }
    const bounds = {
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
    };
    if (!Object.values(bounds).every(Number.isFinite))
      throw new RangeError("Slug bounds exceeded the finite coordinate range.");
    if (bounds.width === 0 || bounds.height === 0) return null;
    return { curves: this.values, bounds, fillRule };
  }
}

/**
 * Degree reduction matched at the endpoints and midpoint. Its maximum parametric
 * error is |P3 - 3P2 + 3P1 - P0| * sqrt(3) / 36. De Casteljau subdivision
 * divides that third difference by eight, so refinement has a defined bound.
 */
function cubicQuadratics(
  out: Curves,
  a: Point,
  b: Point,
  c: Point,
  d: Point,
  tolerance: number,
  depth = 0,
): void {
  const error =
    (Math.hypot(d.x - 3 * c.x + 3 * b.x - a.x, d.y - 3 * c.y + 3 * b.y - a.y) *
      Math.sqrt(3)) /
    36;
  if (!Number.isFinite(error))
    throw new RangeError("Slug cubic exceeded the finite coordinate range.");
  if (error <= tolerance) {
    out.add([
      a.x,
      a.y,
      (3 * b.x + 3 * c.x - a.x - d.x) / 4,
      (3 * b.y + 3 * c.y - a.y - d.y) / 4,
      d.x,
      d.y,
    ]);
    return;
  }
  if (depth >= MAX_DEPTH)
    throw new RangeError("Slug cubic could not meet the requested tolerance.");
  const ab = midpoint(a, b),
    bc = midpoint(b, c),
    cd = midpoint(c, d);
  const abc = midpoint(ab, bc),
    bcd = midpoint(bc, cd),
    middle = midpoint(abc, bcd);
  cubicQuadratics(out, a, ab, abc, middle, tolerance, depth + 1);
  cubicQuadratics(out, middle, bcd, cd, d, tolerance, depth + 1);
}

function filledPath(
  path: Path,
  fillRule: "nonzero" | "evenodd",
  tolerance: number,
): PreparedSlugPath | null {
  const out = new Curves();
  let first: Point | undefined, current: Point | undefined;
  const close = () => {
    if (first && current) out.line(current, first);
    first = current = undefined;
  };
  for (const command of path) {
    switch (command.type) {
      case "move":
        close();
        first = current = command.to;
        break;
      case "line":
        out.line(current!, command.to);
        current = command.to;
        break;
      case "cubic":
        cubicQuadratics(
          out,
          current!,
          command.control1,
          command.control2,
          command.to,
          tolerance,
        );
        current = command.to;
        break;
      case "close":
        close();
        break;
    }
  }
  // Filling an open contour uses an implicit closing edge, as in Canvas and SVG.
  close();
  return out.finish(fillRule);
}

/** Prepare an implicitly closed fill, preserving contour winding and the requested fill rule. */
export function prepareSlugPath(
  path: Path,
  fillRule: "nonzero" | "evenodd" = "nonzero",
  tolerance = DEFAULT_TOLERANCE,
): PreparedSlugPath | null {
  checkTolerance(tolerance);
  checkPath(path, fillRule);
  return filledPath(path, fillRule, tolerance);
}

type Polyline = { points: Point[]; closed: boolean };

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const ux = dx / length,
    uy = dy / length;
  const t = Math.max(0, Math.min(length, (p.x - a.x) * ux + (p.y - a.y) * uy));
  return Math.hypot(p.x - a.x - t * ux, p.y - a.y - t * uy);
}

function flattenCubic(
  points: Point[],
  a: Point,
  b: Point,
  c: Point,
  d: Point,
  tolerance: number,
  depth = 0,
): void {
  if (points.length >= MAX_CURVES)
    throw new RangeError("Slug stroke exceeded the segment budget.");
  // The control hull lies within this distance of the segment, including curves
  // whose controls overshoot a collinear chord or whose endpoints coincide.
  if (
    Math.max(distanceToSegment(b, a, d), distanceToSegment(c, a, d)) <=
    tolerance
  ) {
    if (!SAME(points[points.length - 1], d)) points.push(d);
    return;
  }
  if (depth >= MAX_DEPTH)
    throw new RangeError("Slug stroke could not meet the requested tolerance.");
  const ab = midpoint(a, b),
    bc = midpoint(b, c),
    cd = midpoint(c, d);
  const abc = midpoint(ab, bc),
    bcd = midpoint(bc, cd),
    middle = midpoint(abc, bcd);
  flattenCubic(points, a, ab, abc, middle, tolerance, depth + 1);
  flattenCubic(points, middle, bcd, cd, d, tolerance, depth + 1);
}

function polylines(path: Path, tolerance: number): Polyline[] {
  const contours: Polyline[] = [];
  let contour: Polyline | undefined;
  let current: Point | undefined;
  const finish = () => {
    if (contour) {
      if (
        contour.closed &&
        contour.points.length > 1 &&
        SAME(contour.points[0], contour.points[contour.points.length - 1])
      )
        contour.points.pop();
      contours.push(contour);
    }
    contour = undefined;
    current = undefined;
  };
  for (const command of path) {
    switch (command.type) {
      case "move":
        finish();
        contour = { points: [command.to], closed: false };
        current = command.to;
        break;
      case "line":
        if (!SAME(current!, command.to)) contour!.points.push(command.to);
        current = command.to;
        break;
      case "cubic":
        flattenCubic(
          contour!.points,
          current!,
          command.control1,
          command.control2,
          command.to,
          tolerance,
        );
        current = command.to;
        break;
      case "close":
        contour!.closed = true;
        finish();
        break;
    }
  }
  finish();
  return contours;
}

function offset(p: Point, normal: Point, amount: number): Point {
  return { x: p.x + normal.x * amount, y: p.y + normal.y * amount };
}

/** Quadratic arcs stay within tolerance of the circle, in either winding direction. */
function arc(
  out: Curves,
  center: Point,
  radius: number,
  first: Point,
  last: Point,
  sweep: number,
  tolerance: number,
): void {
  if (sweep === 0) {
    out.line(first, last);
    return;
  }
  let count = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2)));
  // A tangent-intersection quadratic bulges out by r*(cos(h)+sec(h)-2)/2.
  while (true) {
    const cosine = Math.cos(sweep / (2 * count));
    if ((radius * (1 - cosine) ** 2) / (2 * cosine) <= tolerance) break;
    count *= 2;
    if (count > MAX_CURVES)
      throw new RangeError("Slug round stroke exceeded the curve budget.");
  }
  const start = Math.atan2(first.y - center.y, first.x - center.x);
  let previous = first;
  for (let i = 0; i < count; i++) {
    const a = start + (sweep * i) / count,
      b = start + (sweep * (i + 1)) / count;
    const half = (a + b) / 2;
    const controlRadius = radius / Math.cos((b - a) / 2);
    // Reuse the exact endpoint so adjacent boundaries cannot develop a tiny seam.
    const next =
      i + 1 === count
        ? last
        : {
            x: center.x + radius * Math.cos(b),
            y: center.y + radius * Math.sin(b),
          };
    out.add([
      previous.x,
      previous.y,
      center.x + controlRadius * Math.cos(half),
      center.y + controlRadius * Math.sin(half),
      next.x,
      next.y,
    ]);
    previous = next;
  }
}

function disk(
  out: Curves,
  center: Point,
  radius: number,
  tolerance: number,
): void {
  const start = { x: center.x + radius, y: center.y };
  arc(out, center, radius, start, start, Math.PI * 2, tolerance);
}

type Segment = { direction: Point; normal: Point; length: number };
type BoundaryJoin = {
  start: Point;
  end: Point;
  center?: Point;
  sweep?: number;
};

/**
 * Keep an inner offset intersection only when the removed overlap polygon lies
 * within BOTH adjacent segment rectangles. Otherwise retain the center detour:
 * that is algebraically the same boundary as the original rectangle union.
 *
 * In a closed contour we retain one such detour unconditionally. The remaining
 * overlap corrections form an open chain, so at any point we subtract fewer
 * overlaps than covering rectangles. This prevents a false hole in wide closed
 * strokes and preserves union filling for crossings, reversals and short folds.
 */
function boundaryJoin(
  p: Point,
  incoming: Segment,
  outgoing: Segment,
  side: -1 | 1,
  stroke: PathStroke,
  radius: number,
  preserveOverlap: boolean,
): BoundaryJoin {
  const a = offset(p, incoming.normal, side * radius);
  const b = offset(p, outgoing.normal, side * radius);
  const turn = cross(incoming.direction, outgoing.direction);
  const dot = Math.max(
    -1,
    Math.min(
      1,
      incoming.direction.x * outgoing.direction.x +
        incoming.direction.y * outgoing.direction.y,
    ),
  );
  if (turn === 0) {
    // Straight continuations have one common offset point. At an exact reversal
    // keep the segment ends; the round join disk is emitted separately below.
    return dot >= 0 ? { start: a, end: b } : { start: a, end: b, center: p };
  }
  const denominator = 1 + dot;
  const miter =
    denominator > Number.EPSILON
      ? {
          x:
            p.x +
            (side * radius * (incoming.normal.x + outgoing.normal.x)) /
              denominator,
          y:
            p.y +
            (side * radius * (incoming.normal.y + outgoing.normal.y)) /
              denominator,
        }
      : undefined;
  const outside = turn * side < 0;
  if (!outside) {
    // The two offset endpoints project r*abs(sin(turn)) into the neighboring
    // rectangle; the intersection projects r*abs(tan(turn/2)). Both must fit.
    const reach = radius * Math.abs(turn) * Math.max(1, 1 / denominator);
    if (
      !preserveOverlap &&
      miter &&
      reach <= Math.min(incoming.length, outgoing.length)
    ) {
      return { start: miter, end: miter };
    }
    return { start: a, end: b, center: p };
  }
  if (stroke.join === "round")
    return { start: a, end: b, center: p, sweep: Math.atan2(turn, dot) };
  if (
    stroke.join === "miter" &&
    miter &&
    Math.hypot(miter.x - p.x, miter.y - p.y) <=
      radius * (stroke.miterLimit ?? 10)
  ) {
    return { start: miter, end: miter };
  }
  return { start: a, end: b }; // Bevel or a miter beyond its limit.
}

function boundary(
  joins: BoundaryJoin[],
  closed: boolean,
  radius: number,
  tolerance: number,
): Curves {
  const out = new Curves();
  for (let i = 0; i < joins.length; i++) {
    const join = joins[i];
    if (i > 0) out.line(joins[i - 1].end, join.start);
    if (join.sweep !== undefined)
      arc(
        out,
        join.center!,
        radius,
        join.start,
        join.end,
        join.sweep,
        tolerance,
      );
    else if (join.center) {
      out.line(join.start, join.center);
      out.line(join.center, join.end);
    } else out.line(join.start, join.end);
  }
  if (closed) out.line(joins[joins.length - 1].end, joins[0].start);
  return out;
}

function strokePath(
  path: Path,
  stroke: PathStroke,
  tolerance: number,
): PreparedSlugPath | null {
  const out = new Curves();
  const radius = stroke.width / 2;
  // Reserve error for centerline flattening and for the circular joins/caps.
  const approximationTolerance = tolerance / 4;
  for (const contour of polylines(path, approximationTolerance)) {
    const points = contour.points;
    // Canvas removes zero-length segments and point-only contours before stroking.
    if (points.length < 2) continue;
    const count = contour.closed ? points.length : points.length - 1;
    const segments: Segment[] = [];
    for (let i = 0; i < count; i++) {
      const a = points[i],
        b = points[(i + 1) % points.length];
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (!(length > 0) || !Number.isFinite(length))
        throw new RangeError(
          "Slug stroke exceeded the finite coordinate range.",
        );
      const direction = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
      segments.push({
        direction,
        normal: { x: -direction.y, y: direction.x },
        length,
      });
    }
    const right: BoundaryJoin[] = [],
      left: BoundaryJoin[] = [];
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (!contour.closed && (i === 0 || i === points.length - 1)) {
        const segment = segments[i === 0 ? 0 : count - 1];
        const capCenter =
          stroke.cap === "square"
            ? offset(p, segment.direction, i === 0 ? -radius : radius)
            : p;
        const a = offset(capCenter, segment.normal, -radius),
          b = offset(capCenter, segment.normal, radius);
        right.push({ start: a, end: a });
        left.push({ start: b, end: b });
      } else {
        const incoming = segments[(i - 1 + count) % count],
          outgoing = segments[i % count];
        const preserveOverlap = contour.closed && i === 0;
        right.push(
          boundaryJoin(
            p,
            incoming,
            outgoing,
            -1,
            stroke,
            radius,
            preserveOverlap,
          ),
        );
        left.push(
          boundaryJoin(
            p,
            incoming,
            outgoing,
            1,
            stroke,
            radius,
            preserveOverlap,
          ),
        );
        if (
          stroke.join === "round" &&
          cross(incoming.direction, outgoing.direction) === 0 &&
          incoming.direction.x * outgoing.direction.x +
            incoming.direction.y * outgoing.direction.y <
            0
        ) {
          disk(out, p, radius, approximationTolerance);
        }
      }
    }
    // A ribbon's right boundary runs forward; its left boundary runs backward.
    // Keeping these signs is essential: closed inner contours subtract, while
    // independent/reversed source contours still contribute positive coverage.
    const rightBoundary = boundary(
      right,
      contour.closed,
      radius,
      approximationTolerance,
    );
    const leftBoundary = boundary(
      left,
      contour.closed,
      radius,
      approximationTolerance,
    );
    for (const curve of rightBoundary.values) out.add(curve);
    if (!contour.closed) {
      const a = right[right.length - 1].end,
        b = left[left.length - 1].end;
      if (stroke.cap === "round")
        arc(
          out,
          points[points.length - 1],
          radius,
          a,
          b,
          Math.PI,
          approximationTolerance,
        );
      else out.line(a, b);
    }
    for (let i = leftBoundary.values.length - 1; i >= 0; i--) {
      const q = leftBoundary.values[i];
      // Preserve the reference's repeated-END encoding when reversing a line;
      // otherwise reversal introduces a zero derivative at its starting point.
      if (q[2] === q[4] && q[3] === q[5])
        out.line({ x: q[4], y: q[5] }, { x: q[0], y: q[1] });
      else out.add([q[4], q[5], q[2], q[3], q[0], q[1]]);
    }
    if (!contour.closed) {
      const a = left[0].start,
        b = right[0].start;
      if (stroke.cap === "round")
        arc(out, points[0], radius, a, b, Math.PI, approximationTolerance);
      else out.line(a, b);
    }
  }
  return out.finish("nonzero");
}

/**
 * Ordered white-coverage draws: each source shape fills, then strokes. The GPU
 * combines these draws before applying the icon tint/opacity once.
 * Strokes use a bounded polyline approximation and explicit cap/join outlines.
 */
export function prepareSlugGraphic(
  graphic: VectorGraphic,
  tolerance = DEFAULT_TOLERANCE,
): PreparedSlugPath[] {
  checkTolerance(tolerance);
  if (
    !isValidVectorGraphic(graphic) ||
    graphic.shapes.reduce((count, shape) => count + shape.path.length, 0) >
      MAX_COMMANDS
  ) {
    throw new RangeError("Invalid or excessively complex Slug graphic.");
  }
  const prepared: PreparedSlugPath[] = [];
  let curveCount = 0;
  for (const shape of graphic.shapes) {
    const fill = shape.fill && filledPath(shape.path, shape.fill, tolerance);
    const stroke =
      shape.stroke && strokePath(shape.path, shape.stroke, tolerance);
    for (const result of [fill, stroke])
      if (result) {
        curveCount += result.curves.length;
        if (curveCount > MAX_CURVES)
          throw new RangeError("Slug graphic exceeded the curve budget.");
        prepared.push(result);
      }
  }
  return prepared;
}
