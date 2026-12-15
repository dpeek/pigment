import type { Color } from "../core/color";
import type { Point } from "../core/geometry";
import type { UiRect } from "../ui";

export const SNAP_COLOR = { r: 1, g: 100 / 255, b: 196 / 255, a: 1 };

/** A one-pixel screen-space segment with butt caps. */
export function lineRect(
  id: string,
  from: Point,
  to: Point,
  color: Color,
): UiRect {
  const dx = to.x - from.x,
    dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  const cosine = length ? dx / length : 1,
    sine = length ? dy / length : 0;
  return {
    type: "rect",
    id,
    x: 0,
    y: -0.5,
    width: length,
    height: 1,
    transform: {
      a: cosine,
      b: sine,
      c: -sine,
      d: cosine,
      tx: from.x,
      ty: from.y,
    },
    fill: { type: "solid", color },
  };
}
