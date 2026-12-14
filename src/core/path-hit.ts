import type { Point } from "./geometry.ts";
import type { VectorGraphic } from "./path.ts";
import { pathEditorSegments } from "./path-segments.ts";
import type { PathEditorSegment, PathSegmentRef } from "./path-segments.ts";

export type PathSegmentHit = {
  ref: PathSegmentRef;
  t: number;
  point: Point;
  distance: number;
};

const mix = (a: Point, b: Point, t: number): Point => ({
  x: a.x * (1 - t) + b.x * t,
  y: a.y * (1 - t) + b.y * t,
});

function at(segment: PathEditorSegment, t: number): Point {
  if (t === 0) return { ...segment.from };
  if (t === 1) return { ...segment.to };
  if (segment.kind === "line") return mix(segment.from, segment.to, t);
  const a = mix(segment.from, segment.control1, t);
  const b = mix(segment.control1, segment.control2, t);
  const c = mix(segment.control2, segment.to, t);
  return mix(mix(a, b, t), mix(b, c, t), t);
}

function evaluate(coefficients: readonly number[], t: number): number {
  let value = 0;
  for (let i = coefficients.length - 1; i >= 0; i--)
    value = value * t + coefficients[i]!;
  return value;
}

/** Derivative roots partition a polynomial into monotonic intervals. Degree is at most five. */
function rootsInUnitInterval(values: readonly number[]): number[] {
  const coefficients = [...values];
  while (coefficients.length > 1 && coefficients.at(-1) === 0)
    coefficients.pop();
  if (coefficients.length <= 1) return [];
  const magnitude = Math.max(...coefficients.map(Math.abs));
  for (let i = 0; i < coefficients.length; i++) coefficients[i]! /= magnitude;
  if (coefficients.length === 2) {
    const t = -coefficients[0]! / coefficients[1]!;
    return t >= 0 && t <= 1 ? [t] : [];
  }
  const derivative = coefficients.slice(1).map((value, i) => value * (i + 1));
  const boundaries = [
    0,
    ...rootsInUnitInterval(derivative).filter((t) => t > 0 && t < 1),
    1,
  ];
  const roots: number[] = [];
  const tolerance =
    16 *
    Number.EPSILON *
    coefficients.reduce((sum, value) => sum + Math.abs(value), 0);
  for (const t of boundaries) {
    // Repeated roots touch zero without a sign change.
    if (Math.abs(evaluate(coefficients, t)) <= tolerance) roots.push(t);
  }
  for (let i = 1; i < boundaries.length; i++) {
    let low = boundaries[i - 1]!,
      high = boundaries[i]!;
    let lowValue = evaluate(coefficients, low);
    const highValue = evaluate(coefficients, high);
    if (
      lowValue === 0 ||
      highValue === 0 ||
      Math.sign(lowValue) === Math.sign(highValue)
    )
      continue;
    for (let iteration = 0; iteration < 56; iteration++) {
      const middle = (low + high) / 2;
      const value = evaluate(coefficients, middle);
      if (value === 0) {
        low = high = middle;
        break;
      }
      if (Math.sign(value) === Math.sign(lowValue)) {
        low = middle;
        lowValue = value;
      } else high = middle;
    }
    roots.push((low + high) / 2);
  }
  return roots
    .sort((a, b) => a - b)
    .filter((t, i, sorted) => i === 0 || t !== sorted[i - 1]);
}

/** Normalize relative coordinates before products, including opposite-sign extreme inputs. */
function relativePoints(segment: PathEditorSegment, pointer: Point): Point[] {
  const points =
    segment.kind === "line"
      ? [segment.from, segment.to]
      : [segment.from, segment.control1, segment.control2, segment.to];
  const relative = points.map((point) => ({
    x: point.x - pointer.x,
    y: point.y - pointer.y,
  }));
  let magnitude = Math.max(
    ...relative.flatMap((point) => [Math.abs(point.x), Math.abs(point.y)]),
  );
  if (Number.isFinite(magnitude)) {
    magnitude ||= 1;
    return relative.map((point) => ({
      x: point.x / magnitude,
      y: point.y / magnitude,
    }));
  }
  magnitude = Math.max(
    Math.abs(pointer.x),
    Math.abs(pointer.y),
    ...points.flatMap((point) => [Math.abs(point.x), Math.abs(point.y)]),
  );
  return points.map((point) => ({
    x: point.x / magnitude - pointer.x / magnitude,
    y: point.y / magnitude - pointer.y / magnitude,
  }));
}

function candidates(segment: PathEditorSegment, pointer: Point): number[] {
  const points = relativePoints(segment, pointer);
  const a = points[0]!,
    b = points[1]!;
  if (segment.kind === "line") {
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    return lengthSquared
      ? [Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / lengthSquared))]
      : [0];
  }
  const c = points[2]!,
    d = points[3]!;
  const polynomial = Array<number>(6).fill(0);
  for (const axis of ["x", "y"] as const) {
    const position = [
      a[axis],
      3 * (b[axis] - a[axis]),
      3 * (c[axis] - 2 * b[axis] + a[axis]),
      d[axis] - 3 * c[axis] + 3 * b[axis] - a[axis],
    ];
    for (let i = 0; i < 4; i++) {
      for (let j = 1; j < 4; j++)
        polynomial[i + j - 1]! += position[i]! * j * position[j]!;
    }
  }
  // Squared distance has derivative 2 * (curve - pointer) · curve'.
  const roots = rootsInUnitInterval(polynomial);
  // Power-basis cancellation can lose a few ulps. Polish against the stable
  // Bézier form, retaining the isolated roots as candidates as well.
  const first = [a, b, c].map((point, i) => ({
    x: 3 * (points[i + 1]!.x - point.x),
    y: 3 * (points[i + 1]!.y - point.y),
  }));
  const second = first.slice(0, 2).map((point, i) => ({
    x: 2 * (first[i + 1]!.x - point.x),
    y: 2 * (first[i + 1]!.y - point.y),
  }));
  const polished = roots.map((root) => {
    let t = root;
    for (let i = 0; i < 6; i++) {
      const value = mix(
        mix(mix(a, b, t), mix(b, c, t), t),
        mix(mix(b, c, t), mix(c, d, t), t),
        t,
      );
      const velocity = mix(
        mix(first[0]!, first[1]!, t),
        mix(first[1]!, first[2]!, t),
        t,
      );
      const acceleration = mix(second[0]!, second[1]!, t);
      const slope =
        velocity.x ** 2 +
        velocity.y ** 2 +
        value.x * acceleration.x +
        value.y * acceleration.y;
      if (slope === 0) break;
      const next = Math.max(
        0,
        Math.min(1, t - (value.x * velocity.x + value.y * velocity.y) / slope),
      );
      if (next === t) break;
      t = next;
    }
    return t;
  });
  return [0, ...roots, ...polished, 1];
}

/** Nearest path centerline point inside the inclusive radius; ties retain path order. */
export function hitPathSegment(
  graphic: VectorGraphic,
  pointer: Point,
  radius: number,
): PathSegmentHit | undefined {
  if (![pointer.x, pointer.y, radius].every(Number.isFinite) || radius < 0)
    return undefined;
  let nearest: PathSegmentHit | undefined;
  for (const segment of pathEditorSegments(graphic)) {
    for (const t of candidates(segment, pointer)) {
      const point = at(segment, t);
      const distance = Math.hypot(point.x - pointer.x, point.y - pointer.y);
      if (distance <= radius && (!nearest || distance < nearest.distance))
        nearest = { ref: segment.ref, t, point, distance };
    }
  }
  return nearest;
}
