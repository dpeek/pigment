import type { Rect } from '../core/geometry.ts';
import type { UiLayer } from '../ui';
import { PANEL_COLOR, UI_TEXT_COLOR } from './panel';

export const LIST_ROW_FONT = '13px system-ui, sans-serif';
export type ListRowState = { selected: boolean; hovered: boolean; pressed: boolean; focused: boolean; disabled: boolean };

/** List rows emit visuals only; their owner supplies selection, focus and hit testing. */
export function renderListRow(id: string, bounds: Rect, label: string, state: ListRowState): UiLayer {
  const color = state.selected ? { r: 22 / 255, g: 135 / 255, b: 1, a: 1 }
    : state.pressed ? { r: 64 / 255, g: 64 / 255, b: 64 / 255, a: 1 }
    : state.hovered ? { r: 53 / 255, g: 53 / 255, b: 53 / 255, a: 1 } : PANEL_COLOR;
  return {
    rectangles: [{
      type: 'rect', id, ...bounds, cornerRadius: 4, fill: { type: 'solid', color },
      stroke: state.focused ? { width: 2, paint: { type: 'solid', color: UI_TEXT_COLOR } } : undefined,
    }],
    labels: [{
      text: label, font: LIST_ROW_FONT, x: bounds.x + 8, y: bounds.y + bounds.height / 2 + 4.5,
      color: { ...UI_TEXT_COLOR, a: state.disabled ? 0.4 : 1 },
    }],
    icons: [],
  };
}
