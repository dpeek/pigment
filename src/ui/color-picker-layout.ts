import type { Point, Rect } from '../core/geometry.ts';
import type { Paint } from '../core/paint.ts';
import { box, column, findLayout, layout, measureLayout, row } from '../core/layout.ts';
import { containsFieldPoint } from './numeric-field-layout.ts';
import { appContentBounds } from '../app-layout.ts';

export type ColorPickerPart = 'solid' | 'linear' | 'start' | 'end' | 'sv' | 'hue' | 'alpha' | 'done' | 'panel';
export type ColorPickerLayout = {
  panel: Rect;
  header: Rect;
  solid: Rect;
  linear: Rect;
  gradient?: Rect;
  start?: Rect;
  end?: Rect;
  sv: Rect;
  hue: Rect;
  alpha: Rect;
  done: Rect;
  footer: Rect;
  scale: number;
};

function pickerContent(mode: Paint['type'], scale: number, padding: number, doneWidth: number, colorAreaHeight = 156) {
  return column([
    box('header', { width: 'fill', height: 32 * scale }),
    column([
      row([
        box('solid', { width: 'fill', height: 28 * scale }),
        box('linear', { width: 'fill', height: 28 * scale }),
      ], { width: 'fill', gap: 4 }),
      ...(mode === 'linear-gradient' ? [column([
        box('gradient', { width: 'fill', height: 18 * scale }),
        row([
          box('start', { width: 'fill', height: 28 * scale }),
          box('end', { width: 'fill', height: 28 * scale }),
        ], { width: 'fill', gap: 8 }),
      ], { width: 'fill', gap: 8 * scale })] : []),
      box('sv', { width: 'fill', height: 'fill', intrinsic: { width: 220, height: colorAreaHeight } }),
      box('hue', { width: 'fill', height: 16 * scale }),
      box('alpha', { width: 'fill', height: 16 * scale }),
      row([
        box('summary', { width: 'fill', height: 'fill' }),
        box('done', { width: doneWidth, height: 'fill' }),
      ], { id: 'footer', width: 'fill', height: 28 * scale }),
    ], { width: 'fill', height: 'fill', gap: 10 * scale }),
  ], { padding: { left: padding, right: padding, bottom: 8 * scale } });
}

const MODES = ['solid', 'linear-gradient'] as const;
const NATURAL_SIZES = Object.fromEntries(MODES.map((mode) => [mode, measureLayout(pickerContent(mode, 1, 12, 56))])) as Record<Paint['type'], { width: number; height: number }>;
const MINIMUM_HEIGHTS = Object.fromEntries(MODES.map((mode) => [mode, measureLayout(pickerContent(mode, 1, 12, 56, 50)).height])) as Record<Paint['type'], number>;

/** Place the popup beside its owner, keeping every control above the bottom toolbar. */
export function layoutColorPicker(viewportWidth: number, viewportHeight: number, anchor: Rect, mode: Paint['type'] = 'solid'): ColorPickerLayout {
  const viewport = appContentBounds(viewportWidth, viewportHeight);
  const margin = Math.min(viewport.width / 2, viewport.width <= 420 ? 8 : 16);
  const natural = NATURAL_SIZES[mode];
  const width = Math.min(natural.width, Math.max(0, viewport.width - margin * 2));
  const availableHeight = Math.max(0, viewportHeight - margin * 2 - 54);
  const height = Math.min(natural.height, availableHeight);
  const x = anchor.x - width - 12 >= viewport.x + margin ? anchor.x - width - 12
    : Math.max(viewport.x + margin, Math.min(anchor.x + anchor.width - width, viewport.x + viewport.width - margin - width));
  const y = Math.max(margin, Math.min(anchor.y, margin + availableHeight - height));
  const panel = { x, y, width, height };
  const scale = Math.min(1, height / MINIMUM_HEIGHTS[mode]);
  const padding = Math.min(12, width / 2);
  const innerWidth = Math.max(0, width - padding * 2);
  const content = layout(pickerContent(mode, scale, padding, Math.min(56, innerWidth)), panel);
  const bounds = (id: string) => findLayout(content, id).bounds;
  return {
    panel, scale, header: bounds('header'), solid: bounds('solid'), linear: bounds('linear'),
    ...(mode === 'linear-gradient' ? { gradient: bounds('gradient'), start: bounds('start'), end: bounds('end') } : {}),
    sv: bounds('sv'), hue: bounds('hue'), alpha: bounds('alpha'), footer: bounds('footer'), done: bounds('done'),
  };
}

export function pickColorPickerPart(layout: ColorPickerLayout, point: Point): ColorPickerPart | undefined {
  if (!containsFieldPoint(layout.panel, point)) return undefined;
  for (const part of ['solid', 'linear', 'start', 'end', 'sv', 'hue', 'alpha', 'done'] as const) {
    const bounds = layout[part];
    if (bounds && containsFieldPoint(bounds, point)) return part;
  }
  return 'panel';
}

/** Pointer capture may travel outside a control; values stop at its bounds. */
export function colorPickerPosition(bounds: Rect, point: Point): { x: number; y: number } {
  return {
    x: bounds.width > 0 ? Math.max(0, Math.min(1, (point.x - bounds.x) / bounds.width)) : 0,
    y: bounds.height > 0 ? Math.max(0, Math.min(1, (point.y - bounds.y) / bounds.height)) : 0,
  };
}
