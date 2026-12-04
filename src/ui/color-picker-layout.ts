import type { Point, Rect } from '../core/geometry.ts';
import type { RectFill } from '../core/paint.ts';
import { box, column, findLayout, layout, measureLayout, row } from '../core/layout.ts';
import { containsFieldPoint } from './numeric-field-layout.ts';
import { appContentBounds } from '../app-layout.ts';
import { colorTokenIds } from '../theme.ts';
import type { ColorTokenId } from '../theme.ts';

export type ColorPickerPart = 'solid' | 'linear' | 'glass' | 'image' | 'replace' | 'start' | 'end' | 'sv' | 'hue' | 'alpha' | 'done' | 'panel' | `swatch:${ColorTokenId}`;
export type ColorPickerToolbarBounds = { top: number; bottomPanels: readonly Rect[] };
export type ColorPickerLayoutOptions = { solidOnly?: boolean; allowImage?: boolean; imageError?: boolean; toolbars?: ColorPickerToolbarBounds };
export type ColorPickerLayout = {
  panel: Rect;
  header: Rect;
  solid?: Rect;
  linear?: Rect;
  glass?: Rect;
  image?: Rect;
  error?: Rect;
  gradient?: Rect;
  start?: Rect;
  end?: Rect;
  swatches: { token: ColorTokenId; bounds: Rect }[];
  done: Rect;
  footer: Rect;
  scale: number;
} & (
  | { preview: Rect; replace: Rect; sv?: never; hue?: never; alpha?: never; swatchLabel?: never }
  | { preview?: never; replace?: never; sv: Rect; hue: Rect; alpha: Rect; swatchLabel: Rect }
);

function pickerContent(mode: RectFill['type'], scale: number, padding: number, doneWidth: number, options: ColorPickerLayoutOptions, colorAreaHeight = 156, swatchGap = 4) {
  return column([
    box('header', { width: 'fill', height: 32 * scale }),
    column([
      ...(!options.solidOnly ? [row([
        box('solid', { width: 'fill', height: 28 * scale }),
        box('linear', { width: 'fill', height: 28 * scale }),
        box('glass', { width: 'fill', height: 28 * scale }),
        ...(options.allowImage ? [box('image', { width: 'fill', height: 28 * scale })] : []),
      ], { width: 'fill', gap: swatchGap })] : []),
      ...(!options.solidOnly && mode === 'linear-gradient' ? [column([
        box('gradient', { width: 'fill', height: 18 * scale }),
        row([
          box('start', { width: 'fill', height: 28 * scale }),
          box('end', { width: 'fill', height: 28 * scale }),
        ], { width: 'fill', gap: swatchGap * 2 }),
      ], { width: 'fill', gap: 8 * scale })] : []),
      ...(mode === 'image' ? [
        box('preview', { width: 'fill', height: 'fill', intrinsic: { width: 220, height: colorAreaHeight } }),
        box('replace', { width: 'fill', height: 28 * scale }),
      ] : [
        box('sv', { width: 'fill', height: 'fill', intrinsic: { width: 220, height: colorAreaHeight } }),
        box('hue', { width: 'fill', height: 16 * scale }),
        box('alpha', { width: 'fill', height: 16 * scale }),
        column([
          box('swatch-label', { width: 'fill', height: 16 * scale }),
          row(colorTokenIds.map((token) => box(`swatch:${token}`, { width: 'fill', height: 20 * scale })),
            { width: 'fill', gap: swatchGap }),
        ], { width: 'fill', gap: 4 * scale }),
      ]),
      ...(options.imageError ? [box('error', { width: 'fill', height: 20 * scale })] : []),
      row([
        box('summary', { width: 'fill', height: 'fill' }),
        box('done', { width: doneWidth, height: 'fill' }),
      ], { id: 'footer', width: 'fill', height: 28 * scale }),
    ], { width: 'fill', height: 'fill', gap: 10 * scale }),
  ], { padding: { left: padding, right: padding, bottom: 8 * scale } });
}

/** Shift beside a tall action column before shortening the popup above it. */
function avoidBottomToolbars(anchorX: number, width: number, minX: number, maxX: number, bottom: number,
  desiredBottom: number, toolbars: readonly Rect[]) {
  const occupied = toolbars.filter((rect) => rect.width > 0 && rect.height > 0);
  const candidates = [anchorX, ...occupied.flatMap((rect) => [rect.x - width - 8, rect.x + rect.width + 8])]
    .map((x) => Math.max(minX, Math.min(maxX, x))).sort((a, b) => Math.abs(a - anchorX) - Math.abs(b - anchorX));
  let best = { x: anchorX, bottom: -Infinity };
  for (const x of candidates) {
    const overlaps = occupied.filter((rect) => x < rect.x + rect.width && x + width > rect.x);
    const clearance = Math.min(bottom, ...overlaps.map((rect) => rect.y - 8));
    if (clearance >= desiredBottom) return { x, bottom: clearance };
    if (clearance > best.bottom) best = { x, bottom: clearance };
  }
  return best;
}

/** Place the popup beside its owner, keeping every control above or beside the bottom toolbars. */
export function layoutColorPicker(viewportWidth: number, viewportHeight: number, anchor: Rect, mode: RectFill['type'] = 'solid', options: ColorPickerLayoutOptions = {}): ColorPickerLayout {
  const viewport = appContentBounds(viewportWidth, viewportHeight);
  const margin = Math.min(viewport.width / 2, viewport.width <= 420 ? 8 : 16);
  const solidOnly = options.solidOnly ?? false;
  const natural = measureLayout(pickerContent(mode, 1, 12, 56, options));
  const minimumHeight = measureLayout(pickerContent(mode, 1, 12, 56, options, 50)).height;
  const width = Math.min(natural.width, Math.max(0, viewport.width - margin * 2));
  const anchorX = anchor.x - width - 12 >= viewport.x + margin ? anchor.x - width - 12
    : Math.max(viewport.x + margin, Math.min(anchor.x + anchor.width - width, viewport.x + viewport.width - margin - width));
  const top = Math.max(margin, options.toolbars?.top ?? margin);
  const defaultBottom = viewport.height - margin - (options.toolbars ? 0 : 54);
  const { x, bottom } = options.toolbars
    ? avoidBottomToolbars(anchorX, width, viewport.x + margin, viewport.x + viewport.width - margin - width, defaultBottom,
      Math.min(defaultBottom, Math.max(top, anchor.y) + natural.height), options.toolbars.bottomPanels)
    : { x: anchorX, bottom: defaultBottom };
  const availableHeight = Math.max(0, bottom - top);
  const height = Math.min(natural.height, availableHeight);
  const y = Math.max(top, Math.min(anchor.y, bottom - height));
  const panel = { x, y, width, height };
  const scale = Math.min(1, height / minimumHeight);
  const padding = Math.min(12, width / 2);
  const innerWidth = Math.max(0, width - padding * 2);
  const swatchGap = Math.min(4 * scale, innerWidth / (colorTokenIds.length * 2));
  const content = layout(pickerContent(mode, scale, padding, Math.min(56, innerWidth), options, 156, swatchGap), panel);
  const bounds = (id: string) => findLayout(content, id).bounds;
  return {
    panel, scale, header: bounds('header'),
    ...(!solidOnly ? { solid: bounds('solid'), linear: bounds('linear'), glass: bounds('glass') } : {}),
    ...(!solidOnly && options.allowImage ? { image: bounds('image') } : {}),
    ...(options.imageError ? { error: bounds('error') } : {}),
    ...(!solidOnly && mode === 'linear-gradient' ? { gradient: bounds('gradient'), start: bounds('start'), end: bounds('end') } : {}),
    footer: bounds('footer'), done: bounds('done'),
    ...(mode === 'image' ? { preview: bounds('preview'), replace: bounds('replace'), swatches: [] } : {
      sv: bounds('sv'), hue: bounds('hue'), alpha: bounds('alpha'), swatchLabel: bounds('swatch-label'),
      swatches: colorTokenIds.map((token) => ({ token, bounds: bounds(`swatch:${token}`) })),
    }),
  };
}

export function pickColorPickerPart(layout: ColorPickerLayout, point: Point): ColorPickerPart | undefined {
  if (!containsFieldPoint(layout.panel, point)) return undefined;
  for (const part of ['solid', 'linear', 'glass', 'image', 'replace', 'start', 'end', 'sv', 'hue', 'alpha', 'done'] as const) {
    const bounds = layout[part];
    if (bounds && containsFieldPoint(bounds, point)) return part;
  }
  for (const { token, bounds } of layout.swatches) {
    if (bounds.width > 0 && bounds.height > 0 && containsFieldPoint(bounds, point)) return `swatch:${token}`;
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
