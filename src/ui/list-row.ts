import { fontForRole } from './typography.ts';
import type { Rect } from '../core/geometry.ts';
import type { UiLayer, UiRect } from '../ui';
import { focusRing } from './focus-ring.ts';
import { UI_TEXT_COLOR } from './panel';
import type { InteractionFills } from './interaction-fill.ts';
import { themeColor } from '../theme.ts';

export const listRowFont = () => fontForRole('body', 13);
export type ListRowState = { selected: boolean; hovered: boolean; pressed: boolean; focused: boolean; disabled: boolean };

/** List rows emit visuals only; their owner supplies selection, focus and hit testing. */
export function renderListRow(id: string, bounds: Rect, label: string, state: ListRowState, fills?: InteractionFills): UiLayer {
  const tone = state.selected ? 'accent' : state.disabled ? 'disabled' : state.pressed ? 'pressed' : state.hovered ? 'hover' : 'surface';
  const target = themeColor(tone === 'disabled' ? 'surface' : tone);
  const color = fills?.fill(id, tone, target) ?? target;
  const rectangles: UiRect[] = [{
    type: 'rect', id, ...bounds, cornerRadius: 4, fill: { type: 'solid', color },
    stroke: state.focused ? focusRing() : undefined,
  }];
  if (state.focused && state.selected && bounds.width > 4 && bounds.height > 4) {
    // Separate the accent ring from the selected fill inside the clipped row.
    rectangles.push({ type: 'rect', id: `${id}-focus-gap`, x: bounds.x + 2, y: bounds.y + 2,
      width: bounds.width - 4, height: bounds.height - 4, cornerRadius: 2,
      stroke: { width: 1, paint: { type: 'solid', color: themeColor('surface') } } });
  }
  return {
    rectangles,
    labels: [{
      text: label, font: listRowFont(), x: bounds.x + 8, y: bounds.y + bounds.height / 2,
      color: { ...UI_TEXT_COLOR, a: UI_TEXT_COLOR.a * (state.disabled ? 0.4 : 1) },
    }],
    icons: [],
  };
}
