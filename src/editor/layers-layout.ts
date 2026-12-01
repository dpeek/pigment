import type { Point, Rect } from '../core/geometry.ts';
import { containsPoint } from './toolbar-layout.ts';
import { layoutTopPanel, layoutTopPanelBody, measureTopPanelHeight } from './panel-layout.ts';
import { layoutScrollContainer } from '../ui/scroll-container.ts';
import type { ScrollContainer } from '../ui/scroll-container.ts';

export const LAYER_ROW_HEIGHT = 32;
export const LAYER_ROW_GAP = 2;
export const LAYER_ROW_STRIDE = LAYER_ROW_HEIGHT + LAYER_ROW_GAP;

export type LayersLayout = {
  panel: Rect;
  scroll: ScrollContainer;
  rowsWidth: number;
  rowCount: number;
};

/** Top-left panel with a fixed heading above its clipped row viewport. */
export function layoutLayers(viewportWidth: number, viewportHeight: number, rowCount: number, offset: number): LayersLayout {
  const contentHeight = Math.max(0, rowCount * LAYER_ROW_STRIDE - LAYER_ROW_GAP);
  const desiredListHeight = Math.floor(Math.min(Math.max(32, contentHeight), 224, Math.max(0, viewportHeight * 0.3)));
  const panel = layoutTopPanel(viewportWidth, viewportHeight, 'left', measureTopPanelHeight(desiredListHeight));
  const viewport = layoutTopPanelBody(panel);
  const scroll = layoutScrollContainer(viewport, contentHeight, offset);
  return { panel, scroll, rowsWidth: Math.max(0, viewport.width - (scroll.track ? 12 : 0)), rowCount };
}

export function layerRowBounds(layout: LayersLayout, index: number): Rect {
  // Uniform rows retain constant-time addressing, without building a tree for offscreen items.
  return { x: layout.scroll.viewport.x, y: layout.scroll.viewport.y + index * LAYER_ROW_STRIDE - layout.scroll.offset, width: layout.rowsWidth, height: LAYER_ROW_HEIGHT };
}

export function pickLayerRow(layout: LayersLayout, point: Point): number | undefined {
  if (!containsPoint(layout.scroll.viewport, point) || point.x >= layout.scroll.viewport.x + layout.rowsWidth) return undefined;
  const index = Math.floor((point.y - layout.scroll.viewport.y + layout.scroll.offset) / LAYER_ROW_STRIDE);
  return index >= 0 && index < layout.rowCount && containsPoint(layerRowBounds(layout, index), point) ? index : undefined;
}

/** Only materialize visible rows, including the partial row at either clip edge. */
export function visibleLayerRange(layout: LayersLayout): { first: number; end: number } {
  if (layout.scroll.viewport.height <= 0) return { first: 0, end: 0 };
  const first = Math.min(layout.rowCount, Math.floor(layout.scroll.offset / LAYER_ROW_STRIDE));
  const end = Math.min(layout.rowCount, Math.ceil((layout.scroll.offset + layout.scroll.viewport.height) / LAYER_ROW_STRIDE));
  return { first, end };
}
