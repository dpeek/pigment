import { fontForRole } from "./typography.ts";
import type { Rect } from "../core/geometry.ts";
import type { UiLayer, UiRect } from "../ui";
import { themeColor } from "../theme.ts";

export const PANEL_COLOR = themeColor("surface");
export const UI_TEXT_COLOR = themeColor("text");
export const UI_MUTED_COLOR = themeColor("text-muted");

export function surfaceRect(
  id: string,
  bounds: Rect,
  cornerRadius: number,
  shadow?: UiRect["shadow"],
): UiRect {
  return {
    type: "rect",
    id,
    ...bounds,
    cornerRadius,
    fill: { type: "solid", color: PANEL_COLOR },
    shadow,
    occludesForeground: true,
  };
}

/** A screen-space panel made from the same rectangles and text as other controls. */
export function renderPanel(id: string, bounds: Rect, title: string): UiLayer {
  const padding = Math.min(12, bounds.width / 2);
  return {
    rectangles: [surfaceRect(id, bounds, 10)],
    labels: [
      {
        text: title,
        font: fontForRole("title", 12, 500),
        x: bounds.x + padding,
        y: bounds.y + Math.min(32, bounds.height) / 2,
        color: UI_MUTED_COLOR,
      },
    ],
    icons: [],
    clip: bounds,
  };
}
