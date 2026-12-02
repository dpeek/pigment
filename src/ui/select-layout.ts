import type { Point, Rect } from '../core/geometry.ts';
import { containsFieldPoint } from './numeric-field-layout.ts';
import { layoutScrollContainer } from './scroll-container.ts';
import type { ScrollContainer } from './scroll-container.ts';

export const SELECT_ROW_HEIGHT = 32;
export const SELECT_PADDING = 4;

export type SelectPopupLayout = {
  panel: Rect;
  scroll: ScrollContainer;
  rows: { index: number; bounds: Rect }[];
};

/** Keep the menu beside its field and render only the rows intersecting its viewport. */
export function layoutSelectPopup(anchor: Rect, viewport: Rect, count: number, offset = 0): SelectPopupLayout {
  const viewportWidth = Math.max(0, viewport.width), viewportHeight = Math.max(0, viewport.height);
  const marginX = Math.min(8, viewportWidth / 2), marginY = Math.min(8, viewportHeight / 2);
  const left = viewport.x + marginX, right = viewport.x + viewportWidth - marginX;
  const top = viewport.y + marginY, bottom = viewport.y + viewportHeight - marginY;
  const clamp = (value: number, minimum: number, maximum: number) => Math.max(minimum, Math.min(value, maximum));
  const itemCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  const desiredHeight = Math.min(itemCount, 8) * SELECT_ROW_HEIGHT + SELECT_PADDING * 2;
  const belowTop = clamp(anchor.y + anchor.height + 4, top, bottom);
  const aboveBottom = clamp(anchor.y - 4, top, bottom);
  const below = bottom - belowTop, above = aboveBottom - top;
  const placeAbove = below < desiredHeight && above > below;
  const height = Math.min(desiredHeight, placeAbove ? above : below);
  const width = Math.min(Math.max(anchor.width, 220), right - left);
  const panel = {
    x: clamp(anchor.x + anchor.width - width, left, right - width),
    y: placeAbove ? aboveBottom - height : belowTop,
    width, height,
  };
  const paddingX = Math.min(SELECT_PADDING, width / 2), paddingY = Math.min(SELECT_PADDING, height / 2);
  const content = { x: panel.x + paddingX, y: panel.y + paddingY,
    width: width - paddingX * 2, height: height - paddingY * 2 };
  const scroll = layoutScrollContainer(content, itemCount * SELECT_ROW_HEIGHT, Number.isFinite(offset) ? offset : 0);
  const rows: SelectPopupLayout['rows'] = [];
  if (content.width > 0 && content.height > 0) {
    const start = Math.floor(scroll.offset / SELECT_ROW_HEIGHT);
    const end = Math.min(itemCount, Math.ceil((scroll.offset + content.height) / SELECT_ROW_HEIGHT));
    for (let index = start; index < end; index++) {
      rows.push({ index, bounds: { x: content.x, y: content.y + index * SELECT_ROW_HEIGHT - scroll.offset,
        width: content.width - (scroll.track?.width ?? 0), height: SELECT_ROW_HEIGHT } });
    }
  }
  return { panel, scroll, rows };
}

/** Padding, scrollbar tracks and clipped portions of rows never select an option. */
export function selectOptionAt(layout: SelectPopupLayout, point: Point): number | undefined {
  if (!containsFieldPoint(layout.scroll.viewport, point)) return undefined;
  return layout.rows.find(({ bounds }) => containsFieldPoint(bounds, point))?.index;
}
