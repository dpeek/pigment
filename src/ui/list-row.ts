import type { Rect } from '../core/geometry.ts';
import type { UiLayer } from '../ui';
import { PANEL_COLOR, UI_TEXT_COLOR } from './panel';
import { themeColor } from '../theme.ts';

export const LIST_ROW_FONT = '13px system-ui, sans-serif';
export type ListRowState = { selected: boolean; hovered: boolean; pressed: boolean; focused: boolean; disabled: boolean };

/** List rows emit visuals only; their owner supplies selection, focus and hit testing. */
export function renderListRow(id: string, bounds: Rect, label: string, state: ListRowState): UiLayer {
  const color = state.selected ? themeColor('accent')
    : state.pressed ? themeColor('pressed')
    : state.hovered ? themeColor('hover') : PANEL_COLOR;
  return {
    rectangles: [{
      type: 'rect', id, ...bounds, cornerRadius: 4, fill: { type: 'solid', color },
      stroke: state.focused ? { width: 2, paint: { type: 'solid', color: UI_TEXT_COLOR } } : undefined,
    }],
    labels: [{
      text: label, font: LIST_ROW_FONT, x: bounds.x + 8, y: bounds.y + bounds.height / 2 + 4.5,
      color: { ...UI_TEXT_COLOR, a: UI_TEXT_COLOR.a * (state.disabled ? 0.4 : 1) },
    }],
    icons: [],
  };
}
