import type { Rect } from '../core/geometry.ts';
import type { UiLayer } from '../ui';

export const PANEL_COLOR = { r: 36 / 255, g: 36 / 255, b: 36 / 255, a: 1 };
export const UI_TEXT_COLOR = { r: 1, g: 1, b: 1, a: 1 };
export const UI_MUTED_COLOR = { r: 1, g: 1, b: 1, a: 0.65 };

/** A screen-space panel made from the same rectangles and text as other controls. */
export function renderPanel(id: string, bounds: Rect, title: string): UiLayer {
  const padding = Math.min(12, bounds.width / 2);
  return {
    rectangles: [
      { type: 'rect', id, ...bounds, cornerRadius: 10, fill: { type: 'solid', color: PANEL_COLOR } },
    ],
    labels: [
      { text: title, font: '500 12px system-ui, sans-serif', x: bounds.x + padding, y: bounds.y + 21, color: UI_MUTED_COLOR },
    ],
    icons: [],
    clip: bounds,
  };
}
