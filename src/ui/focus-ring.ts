import type { Color } from "../core/color.ts";
import type { Rect } from "../core/geometry.ts";
import type { Stroke } from "../core/stroke.ts";
import { themeColor } from "../theme.ts";
import type { UiRect } from "../ui.ts";

/** Inset to keep the focus indicator visible inside clipped panels and previews. */
export function focusRing(color: Color = themeColor("accent")): Stroke {
  return { width: 2, paint: { type: "solid", color } };
}

/** A one-pixel gap keeps the ring distinct even when the control has an accent fill. */
export function focusOutline(
  id: string,
  bounds: Rect,
  cornerRadius: number,
): UiRect {
  const stroke = focusRing();
  const outset = stroke.width + 1;
  return {
    type: "rect",
    id,
    x: bounds.x - outset,
    y: bounds.y - outset,
    width: bounds.width + 2 * outset,
    height: bounds.height + 2 * outset,
    cornerRadius: cornerRadius + outset,
    stroke,
  };
}
