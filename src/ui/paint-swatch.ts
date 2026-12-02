import type { Color } from '../core/color';
import type { Rect } from '../core/geometry';
import type { Paint } from '../core/paint';
import type { UiRect } from '../ui';

export function paintSwatch(id: string, bounds: Rect, paint: Paint, cornerRadius = 2, tint?: Color): UiRect {
  return {
    type: 'rect', id, ...bounds, cornerRadius,
    checkerboard: { cellSize: Math.max(3, Math.min(6, bounds.height / 2)), light: 0.65, dark: 0.35 },
    fill: paint.type === 'linear-gradient'
      ? { ...paint, start: { x: 0, y: 0 }, end: { x: bounds.width, y: 0 } } : paint,
    // A full-width inset stroke applies the disabled tint inside the same antialiased edge.
    stroke: tint && { width: Math.min(bounds.width, bounds.height) / 2, paint: { type: 'solid', color: tint } },
  };
}
