import type { Color } from "../core/color";
import type { Rect } from "../core/geometry";
import { isGradient, type RectFill } from "../core/paint";
import type { UiRect } from "../ui";

export function paintSwatch(
  id: string,
  bounds: Rect,
  paint: RectFill,
  cornerRadius = 2,
  tint?: Color,
): UiRect {
  // A compact material preview keeps glass identifiable without refracting the inspector.
  const fill: RectFill =
    paint.type === "liquid-glass"
      ? {
          type: "linear-gradient",
          start: { x: 0, y: 0 },
          end: { x: bounds.width, y: bounds.height },
          colors: [
            {
              r: 0.8 + paint.color.r * 0.2,
              g: 0.8 + paint.color.g * 0.2,
              b: 0.8 + paint.color.b * 0.2,
              a: paint.color.a,
            },
            {
              r: 0.25 + paint.color.r * 0.3,
              g: 0.25 + paint.color.g * 0.3,
              b: 0.25 + paint.color.b * 0.3,
              a: paint.color.a,
            },
          ],
        }
      : !isGradient(paint)
        ? paint
        : paint.type === "linear-gradient"
          ? { ...paint, start: { x: 0, y: 0 }, end: { x: bounds.width, y: 0 } }
          : {
              type: paint.type,
              interpolation: paint.interpolation,
              stops: paint.stops,
              start: { x: bounds.width / 2, y: bounds.height / 2 },
              end: { x: bounds.width, y: bounds.height / 2 },
              secondary: { x: bounds.width / 2, y: bounds.height },
            };
  return {
    type: "rect",
    id,
    ...bounds,
    cornerRadius,
    checkerboard: {
      cellSize: Math.max(3, Math.min(6, bounds.height / 2)),
      light: 0.65,
      dark: 0.35,
    },
    fill,
    // A full-width inset stroke applies the disabled tint inside the same antialiased edge.
    stroke: tint && {
      width: Math.min(bounds.width, bounds.height) / 2,
      paint: { type: "solid", color: tint },
    },
  };
}
