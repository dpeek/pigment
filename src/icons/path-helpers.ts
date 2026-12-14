import type { Path, PathCommand, VectorGraphic } from "../core/path.ts";

/** Small authoring helpers; their output is ordinary editable path data. */
export const move = (x: number, y: number): PathCommand => ({
  type: "move",
  to: { x, y },
});
export const line = (x: number, y: number): PathCommand => ({
  type: "line",
  to: { x, y },
});
export const cubic = (
  c1x: number,
  c1y: number,
  c2x: number,
  c2y: number,
  x: number,
  y: number,
): PathCommand => ({
  type: "cubic",
  control1: { x: c1x, y: c1y },
  control2: { x: c2x, y: c2y },
  to: { x, y },
});
export const close = (): PathCommand => ({ type: "close" });

// A circular quarter arc as a cubic: maximum radial error < 0.000273 × radius.
const QUARTER_ARC = (4 / 3) * Math.tan(Math.PI / 8);

export function roundedRect(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): Path {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  if (r === 0)
    return [
      move(x, y),
      line(x + width, y),
      line(x + width, y + height),
      line(x, y + height),
      close(),
    ];
  const k = r * QUARTER_ARC;
  const right = x + width,
    bottom = y + height;
  return [
    move(x + r, y),
    line(right - r, y),
    cubic(right - r + k, y, right, y + r - k, right, y + r),
    line(right, bottom - r),
    cubic(right, bottom - r + k, right - r + k, bottom, right - r, bottom),
    line(x + r, bottom),
    cubic(x + r - k, bottom, x, bottom - r + k, x, bottom - r),
    line(x, y + r),
    cubic(x, y + r - k, x + r - k, y, x + r, y),
    close(),
  ];
}

export function circle(cx: number, cy: number, radius: number): Path {
  const k = radius * QUARTER_ARC;
  return [
    move(cx + radius, cy),
    cubic(cx + radius, cy + k, cx + k, cy + radius, cx, cy + radius),
    cubic(cx - k, cy + radius, cx - radius, cy + k, cx - radius, cy),
    cubic(cx - radius, cy - k, cx - k, cy - radius, cx, cy - radius),
    cubic(cx + k, cy - radius, cx + radius, cy - k, cx + radius, cy),
    close(),
  ];
}

export function strokeIcon(...paths: Path[]): VectorGraphic {
  return {
    viewBox: { x: 0, y: 0, width: 24, height: 24 },
    shapes: paths.map((path) => ({
      path,
      stroke: { width: 2, cap: "round", join: "round" },
    })),
  };
}

export function fillIcon(...paths: Path[]): VectorGraphic {
  return {
    viewBox: { x: 0, y: 0, width: 24, height: 24 },
    shapes: paths.map((path) => ({ path, fill: "nonzero" })),
  };
}
