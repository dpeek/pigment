import {
  transformPoint,
  type Affine2D,
  type Point,
  type Rect,
} from "../core/geometry.ts";
import { SNAP_DISTANCE } from "../core/snapping.ts";
import type { GradientStop } from "../core/paint.ts";
import type { UiRect } from "../ui.ts";
import { lineRect, SNAP_COLOR } from "./line.ts";

export type GradientSnap = {
  enabled: boolean;
  shift: boolean;
  bounds: Pick<Rect, "width" | "height">;
  guides: UiRect[];
};

// Limit attraction on short ramps so positions between landmarks remain usable.
export function snapStop(
  offset: number,
  span: number,
  stops: readonly GradientStop[],
  active: number,
) {
  let best: number | undefined;
  let distance = Math.min(0.04, SNAP_DISTANCE / span);
  function consider(target: number) {
    const d = Math.abs(offset - target);
    if (d <= distance) {
      best = target;
      distance = d;
    }
  }
  for (const t of [0, 0.25, 0.5, 0.75, 1]) consider(t);
  stops.forEach((stop, i) => {
    if (i !== active) consider(stop.offset);
  });
  return best;
}

function scale(transform: Affine2D, x: number, y: number) {
  return Math.hypot(
    transform.a * x + transform.c * y,
    transform.b * x + transform.d * y,
  );
}

/** Snap in local space, measuring the attraction distance in screen pixels. */
export function snapPoint(
  point: Point,
  transform: Affine2D,
  snap: GradientSnap,
  pivot?: Point,
): Point {
  const { enabled, shift, bounds, guides } = snap;
  if (shift && pivot) {
    const dx = point.x - pivot.x,
      dy = point.y - pivot.y;
    const step = Math.PI / 12;
    const angle = Math.round(Math.atan2(dy, dx) / step) * step;
    const length = Math.hypot(dx, dy);
    const x = Math.cos(angle),
      y = Math.sin(angle);
    return {
      x: pivot.x + (Math.abs(x) < 1e-10 ? 0 : x * length),
      y: pivot.y + (Math.abs(y) < 1e-10 ? 0 : y * length),
    };
  }
  if (!enabled) return point;
  const result = { ...point };
  for (const axis of ["x", "y"] as const) {
    const horizontal = axis === "x";
    const extent = horizontal ? bounds.width : bounds.height;
    const pixels = horizontal ? scale(transform, 1, 0) : scale(transform, 0, 1);
    const targets = [0, extent / 2, extent];
    if (pivot) targets.push(pivot[axis]);
    let best: number | undefined;
    let distance = SNAP_DISTANCE;
    for (const target of targets) {
      const d = Math.abs(target - point[axis]) * pixels;
      if (d <= distance) {
        best = target;
        distance = d;
      }
    }
    if (best === undefined) continue;
    result[axis] = best;
    const cross = horizontal ? point.y : point.x;
    const low = Math.min(0, cross),
      high = Math.max(horizontal ? bounds.height : bounds.width, cross);
    const at = (t: number) =>
      transformPoint(
        transform,
        horizontal ? { x: best, y: t } : { x: t, y: best },
      );
    guides.push(
      lineRect("gradient-snap-" + axis, at(low), at(high), SNAP_COLOR),
    );
  }
  return result;
}

/** Stretch along the existing secondary axis, including any skew from resizing. */
export function stretchRadius(
  start: Point,
  end: Point,
  side: Point,
  target: Point,
  transform: Affine2D,
  snap: GradientSnap,
): Point {
  const u = side.x - start.x,
    v = side.y - start.y;
  const length = Math.hypot(u, v);
  if (!length) return target;
  const x = u / length,
    y = v / length;
  const projection = (target.x - start.x) * x + (target.y - start.y) * y;
  let radius = Math.max(1, projection);
  const primary = Math.hypot(end.x - start.x, end.y - start.y);
  const equal =
    primary > 0 &&
    (snap.shift ||
      (snap.enabled &&
        Math.abs(radius - primary) * scale(transform, x, y) <= SNAP_DISTANCE));
  if (equal) radius = primary;
  const secondary = { x: start.x + x * radius, y: start.y + y * radius };
  if (equal) {
    for (const [name, p] of [
      ["primary", end],
      ["secondary", secondary],
    ] as const) {
      snap.guides.push(
        lineRect(
          "gradient-snap-" + name,
          transformPoint(transform, start),
          transformPoint(transform, p),
          SNAP_COLOR,
        ),
      );
    }
  }
  return secondary;
}
