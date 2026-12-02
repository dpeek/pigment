import type { UiOverlay } from '../ui';
import { themeColor } from '../theme.ts';

export type MeasureText = (text: string, font: string) => number;

export type KeyboardShortcut = {
  width: number;
  height: number;
  render(x: number, y: number, id: string): UiOverlay;
};

const FONT = '11px system-ui, sans-serif';
const HEIGHT = 20;
const HORIZONTAL_PADDING = 6;

/** A measured shortcut badge that emits ordinary UI rectangles and text. */
export function createKeyboardShortcut(text: string, measureText: MeasureText): KeyboardShortcut {
  const width = Math.max(20, Math.ceil(measureText(text, FONT)) + HORIZONTAL_PADDING * 2);

  return {
    width,
    height: HEIGHT,
    render(x, y, id) {
      return {
        rectangles: [{
          type: 'rect', id, x, y, width, height: HEIGHT, cornerRadius: 4,
          fill: { type: 'solid', color: themeColor('hover') },
          stroke: { width: 1, paint: { type: 'solid', color: themeColor('border') } },
        }],
        labels: [{
          text, font: FONT, x: x + width / 2, y: y + 14,
          align: 'center', color: themeColor('text'),
        }],
        icons: [],
      };
    },
  };
}
