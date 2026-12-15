import { invert, transformPoint } from "../core/geometry.ts";
import type { Affine2D, Point, Rect } from "../core/geometry.ts";
import {
  angularPosition,
  gradientPosition,
  gradientStops,
  secondaryPoint,
} from "../core/paint.ts";
import type {
  GradientChange,
  GradientStop,
  GradientPaint,
} from "../core/paint.ts";
import type { UiRect } from "../ui.ts";
import {
  snapPoint,
  stretchRadius,
  type GradientSnap,
} from "./gradient-snapping.ts";
import { lineRect, SNAP_COLOR } from "./line.ts";
import { paintSwatch } from "./paint-swatch.ts";

type Axis = { start: Point; end: Point };
export type GradientHandle =
  "start" | "end" | "secondary" | "axis" | "ring" | number;
export type GradientHandles = Axis & {
  pins: Point[];
  transform: Affine2D;
  inverse: Affine2D;
  type: GradientPaint["type"];
  secondary?: Point;
  ringInverse?: Affine2D;
};

function along({ start, end }: Axis, offset: number) {
  return {
    x: start.x + (end.x - start.x) * offset,
    y: start.y + (end.y - start.y) * offset,
  };
}

const tau = 2 * Math.PI;
function onEllipse({ start, end }: Axis, side: Point, t: number): Point {
  const u = Math.cos(t * tau),
    v = Math.sin(t * tau);
  return {
    x: start.x + (end.x - start.x) * u + (side.x - start.x) * v,
    y: start.y + (end.y - start.y) * u + (side.y - start.y) * v,
  };
}

/** Read angles in gradient coordinates, even through a skewed frame. */
export function ringPosition(handles: GradientHandles, point: Point): number {
  if (!handles.ringInverse) return 0;
  const p = transformPoint(handles.ringInverse, point);
  return angularPosition(p.x, p.y);
}

/** Paint geometry lives in local pixels. Hit radii and pin spacing live on screen. */
export function gradientHandles(
  paint: GradientPaint,
  transform: Affine2D,
): GradientHandles | undefined {
  const inverse = invert(transform);
  if (!inverse) return;
  const start = transformPoint(transform, paint.start);
  const end = transformPoint(transform, paint.end);
  const dx = end.x - start.x,
    dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  const secondary =
    paint.type === "linear-gradient"
      ? undefined
      : transformPoint(transform, secondaryPoint(paint));
  const ringInverse =
    paint.type === "angular-gradient" && secondary
      ? (invert({
          a: dx,
          b: dy,
          c: secondary.x - start.x,
          d: secondary.y - start.y,
          tx: start.x,
          ty: start.y,
        }) ?? undefined)
      : undefined;
  const pins = gradientStops(paint).map((stop) => {
    if (ringInverse && secondary) {
      const p = onEllipse({ start, end }, secondary, stop.offset);
      // Offset the two seam colors along the tangent so both remain selectable.
      if (stop.offset === 0 || stop.offset === 1) {
        const sign =
          (stop.offset === 0 ? 1 : -1) *
          Math.sign(
            ringInverse.a * ringInverse.d - ringInverse.b * ringInverse.c,
          );
        p.x += (dx * 18 - dy * sign * 11) / length;
        p.y += (dy * 18 + dx * sign * 11) / length;
      }
      return p;
    }
    const p = along({ start, end }, stop.offset);
    return {
      x: p.x - (length ? (dy / length) * 20 : 0),
      y: p.y + (length ? (dx / length) * 20 : 20),
    };
  });
  return {
    type: paint.type,
    start,
    end,
    pins,
    transform,
    inverse,
    secondary,
    ringInverse,
  };
}

export function rampPins(bounds: Rect, stops: readonly GradientStop[]) {
  return stops.map(({ offset }) => ({
    x: bounds.x + bounds.width * offset,
    y: bounds.y + bounds.height / 2,
  }));
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export function nearestPin(pins: Point[], point: Point, active: number) {
  let best = 10,
    index: number | undefined;
  pins.forEach((p, i) => {
    const d = distance(p, point);
    if (d < best || (d === best && i === active)) {
      best = d;
      index = i;
    }
  });
  return index;
}

export function pickGradient(
  handles: GradientHandles,
  point: Point,
  active: number,
): GradientHandle | undefined {
  const { start, end, pins, secondary, type } = handles;
  const a = distance(point, start),
    b = distance(point, end);
  if (Math.min(a, b) <= 9) return a < b ? "start" : "end";
  if (
    secondary &&
    type !== "angular-gradient" &&
    distance(secondary, point) <= 9
  )
    return "secondary";
  const pin = nearestPin(pins, point, active);
  if (pin !== undefined) return pin;
  if (
    secondary &&
    handles.ringInverse &&
    distance(
      onEllipse(handles, secondary, ringPosition(handles, point)),
      point,
    ) <= 7
  )
    return "ring";
  if (distance(point, along(handles, gradientPosition(point, start, end))) <= 5)
    return "axis";
}

/** Screen pixels per unit of offset, measured along the ellipse tangent for angular ramps. */
export function stopSpan(
  { start, end, secondary, ringInverse }: GradientHandles,
  t: number,
): number {
  const dx = end.x - start.x,
    dy = end.y - start.y;
  if (!ringInverse || !secondary) return Math.hypot(dx, dy);
  const c = Math.cos(t * tau),
    s = Math.sin(t * tau);
  return (
    tau *
    Math.hypot(
      (secondary.x - start.x) * c - dx * s,
      (secondary.y - start.y) * c - dy * s,
    )
  );
}

/** Always derive displacements from the original press to avoid accumulating drift. */
export function dragAxis(
  paint: GradientPaint,
  handles: GradientHandles,
  handle: Exclude<GradientHandle, number | "ring">,
  from: Point,
  to: Point,
  snap: GradientSnap,
): GradientChange {
  const a = transformPoint(handles.inverse, from),
    b = transformPoint(handles.inverse, to);
  const delta = { x: b.x - a.x, y: b.y - a.y };
  const move = (p: Point) => ({ x: p.x + delta.x, y: p.y + delta.y });
  const { transform } = handles;
  const { start, end } = paint;
  if (
    handle === "axis" ||
    (handle === "start" && paint.type !== "linear-gradient")
  ) {
    const anchor = paint.type === "linear-gradient" ? along(paint, 0.5) : start;
    const target = snapPoint(move(anchor), transform, snap);
    delta.x = target.x - anchor.x;
    delta.y = target.y - anchor.y;
    return {
      kind: "gradientAxis",
      start: move(start),
      end: move(end),
      ...(paint.type !== "linear-gradient" && paint.secondary
        ? { secondary: move(paint.secondary) }
        : {}),
    };
  }
  if (paint.type !== "linear-gradient") {
    const side = secondaryPoint(paint);
    const x = end.x - start.x,
      y = end.y - start.y;
    const u = side.x - start.x,
      v = side.y - start.y;
    if (handle === "secondary") {
      const secondary = stretchRadius(
        start,
        end,
        side,
        move(side),
        transform,
        snap,
      );
      return { kind: "gradientAxis", start, end, secondary };
    }
    const next = snapPoint(move(end), transform, snap, start);
    const nx = next.x - start.x,
      ny = next.y - start.y;
    const before = Math.hypot(x, y),
      after = Math.hypot(nx, ny);
    // A collapsed axis can be reopened without leaving its second radius
    // stuck at the center or parallel to the new direction.
    if (!before || !after || x * v === y * u)
      return {
        kind: "gradientAxis",
        start,
        end: next,
        secondary: { x: start.x - ny, y: start.y + nx },
      };
    const divisor =
      before * (paint.type === "angular-gradient" ? before : after);
    const cos = (x * nx + y * ny) / divisor,
      sin = (x * ny - y * nx) / divisor;
    return {
      kind: "gradientAxis",
      start,
      end: next,
      secondary: {
        x: start.x + u * cos - v * sin,
        y: start.y + u * sin + v * cos,
      },
    };
  }
  return {
    kind: "gradientAxis",
    start:
      handle === "end" ? start : snapPoint(move(start), transform, snap, end),
    end:
      handle === "start" ? end : snapPoint(move(end), transform, snap, start),
  };
}

const white = { r: 1, g: 1, b: 1, a: 1 };
const ink = { r: 0.08, g: 0.08, b: 0.1, a: 0.9 };
function centered(p: Point, size: number) {
  return { x: p.x - size / 2, y: p.y - size / 2, width: size, height: size };
}
export function drawPins(
  prefix: string,
  pins: Point[],
  stops: readonly GradientStop[],
  active: number,
  snapped = false,
): UiRect[] {
  const out: UiRect[] = [];
  function draw(index: number) {
    const id = prefix + "-" + index;
    const p = pins[index],
      selected = index === active;
    const size = selected ? 18 : 14;
    out.push(
      {
        type: "rect",
        id: id + "-ring",
        ...centered(p, size),
        cornerRadius: size / 2,
        fill: { type: "solid", color: white },
        stroke: {
          width: selected ? 2 : 1,
          paint: {
            type: "solid",
            color: selected && snapped ? SNAP_COLOR : ink,
          },
        },
      },
      paintSwatch(
        id,
        centered(p, size - 6),
        { type: "solid", color: stops[index].color },
        size / 2,
      ),
    );
  }
  pins.forEach((_, i) => {
    if (i !== active) draw(i);
  });
  draw(active);
  return out;
}

export function drawGradient(
  handles: GradientHandles,
  stops: readonly GradientStop[],
  active: number,
  guides: UiRect[] = [],
  snapped = false,
): UiRect[] {
  const { start, end, pins } = handles;
  const line = lineRect("gradient-axis", start, end, white);
  const out: UiRect[] = [
    {
      ...line,
      id: "gradient-axis-outline",
      y: -1.5,
      height: 3,
      fill: { type: "solid", color: ink },
    },
    line,
  ];
  const { secondary, type } = handles;
  const angular = type === "angular-gradient";
  if (secondary) {
    const diamond = type === "diamond-gradient";
    const segments = diamond ? 4 : 80;
    const guide = { ...white, a: 0.78 };
    function guideLine(id: string, from: Point, to: Point) {
      const edge = lineRect(id, from, to, guide);
      out.push(
        {
          ...edge,
          id: id + "-contrast",
          y: -1.25,
          height: 2.5,
          fill: { type: "solid", color: { ...ink, a: 0.32 } },
        },
        edge,
      );
    }
    for (let i = 0; i < segments; i++) {
      if (!diamond && !angular && i % 2) continue;
      guideLine(
        "gradient-guide-" + i,
        onEllipse(handles, secondary, i / segments),
        onEllipse(handles, secondary, (i + 1) / segments),
      );
    }
    if (!angular) guideLine("gradient-secondary-axis", start, secondary);
  }
  out.push(...guides);
  pins.forEach((p, i) => {
    if (angular && stops[i].offset > 0 && stops[i].offset < 1) return;
    out.push(
      lineRect(
        "gradient-tick-" + i,
        angular ? end : along(handles, stops[i].offset),
        p,
        white,
      ),
    );
  });
  for (const name of ["start", "end", "secondary"] as const) {
    const center = handles[name];
    if (!center || (angular && name === "secondary")) continue;
    out.push({
      type: "rect",
      id: "gradient-" + name,
      ...centered(center, 12),
      cornerRadius: name === "start" && secondary ? 6 : 2,
      fill: { type: "solid", color: ink },
      stroke: { width: 2, paint: { type: "solid", color: white } },
    });
  }
  return [...out, ...drawPins("gradient-stop", pins, stops, active, snapped)];
}
