import type { Rect } from "../core/geometry.ts";
import { themeColor } from "../theme.ts";
import type { UiOverlay, UiRect } from "../ui.ts";
import { renderButton } from "./button.ts";
import type { ButtonProps, ButtonState } from "./button.ts";
import { surfaceRect } from "./panel.ts";

/** Floating toolbars share their glass surface and restrained shadow. */
export function renderToolbarPanel(
  id: string,
  bounds: Rect & { cornerRadius: number },
): UiRect {
  const rect = surfaceRect(id, bounds, bounds.cornerRadius, "glass");
  rect.fill = {
    type: "liquid-glass",
    color: themeColor("surface"),
    lens: {
      depth: 0.4,
      bend: 1.1,
      dispersion: 0.1,
      zoom: 1,
      frost: 3,
      rim: 0.4,
    },
  };
  return rect;
}

/** Light catches hovered glass tools while selection and focus keep their usual treatment. */
export function renderToolbarButton(
  props: ButtonProps,
  state: ButtonState = {},
): UiOverlay {
  const light = themeColor("text");
  const colors = {
    surface: { ...light, a: 0 },
    hover: { ...light, a: light.a * 0.1 },
    pressed: { ...light, a: light.a * 0.18 },
    accent: themeColor("accent"),
    text: light,
  };
  const drawing = renderButton(props, state, colors);
  const highlight = drawing.rectangles[0]?.fill;
  const icon = drawing.icons[0];
  if (
    !state.disabled &&
    !state.selected &&
    icon &&
    highlight?.type === "solid" &&
    highlight.color.a > 0
  ) {
    const size = icon.width * 0.5;
    // Fade the halo with the existing hover/press transition, keeping the vector sharp.
    const halo: UiRect = {
      type: "rect",
      id: `${props.id}-halo`,
      x: icon.x + (icon.width - size) / 2,
      y: icon.y + (icon.height - size) / 2,
      width: size,
      height: size,
      cornerRadius: size / 2,
      fill: { type: "solid", color: { ...light, a: highlight.color.a * 0.7 } },
      dropShadow: {
        offsetX: 0,
        offsetY: 0,
        blur: icon.width * 0.4,
        color: light,
      },
    };
    return { ...drawing, rectangles: [...drawing.rectangles, halo] };
  }
  return drawing;
}
