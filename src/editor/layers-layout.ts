import type { Point, Rect } from '../core/geometry.ts';
import { containsPoint } from './toolbar-layout.ts';
import { layoutAccordionWidth } from '../ui/accordion-layout.ts';
import { layoutEditorPanels, layoutEditorPanelHeader, layoutEditorPanelBody, measureEditorPanelHeight, LAYER_ROW_HEIGHT, LAYER_ROW_GAP, LAYER_ROW_STRIDE } from './panel-layout.ts';
import { layoutScrollContainer } from '../ui/scroll-container.ts';
import type { ScrollContainer } from '../ui/scroll-container.ts';

export { LAYER_ROW_HEIGHT, LAYER_ROW_GAP, LAYER_ROW_STRIDE } from './panel-layout.ts';

export type LayersLayout = {
  panel: Rect;
  header: Rect;
  scroll: ScrollContainer;
  rowClip: Rect;
  rowsWidth: number;
  rowCount: number;
};

/** First sidebar panel with a fixed heading above its clipped row viewport. */
export function layoutLayers(viewportWidth: number, viewportHeight: number, rowCount: number, offset: number, expansion: number | boolean = 1): LayersLayout {
  const contentHeight = Math.max(0, rowCount * LAYER_ROW_STRIDE - LAYER_ROW_GAP);
  const { layers, openLayersHeight } = layoutEditorPanels(viewportWidth, viewportHeight, rowCount, Infinity, expansion);
  const closedSize = Math.min(measureEditorPanelHeight(0, false), openLayersHeight);
  const panel = layoutAccordionWidth(layers, viewportWidth, Number(expansion), closedSize);
  const header = layoutEditorPanelHeader(panel);
  const viewport = layoutEditorPanelBody(expansion ? { ...layers, height: openLayersHeight } : layers);
  const scroll = layoutScrollContainer(viewport, contentHeight, offset);
  const rowClip = layoutEditorPanelBody(panel);
  return { panel, header, scroll, rowClip, rowsWidth: Math.max(0, viewport.width - (scroll.track ? 12 : 0)), rowCount };
}

/** Keep the scrollbar gutter out of the revealed part of the rows. */
export function layerRowsClip(layout: LayersLayout): Rect {
  return { ...layout.rowClip, width: Math.max(0, layout.scroll.viewport.x + layout.rowsWidth - layout.rowClip.x) };
}

export function layerRowBounds(layout: LayersLayout, index: number): Rect {
  // Uniform rows retain constant-time addressing, without building a tree for offscreen items.
  return { x: layout.scroll.viewport.x, y: layout.scroll.viewport.y + index * LAYER_ROW_STRIDE - layout.scroll.offset, width: layout.rowsWidth, height: LAYER_ROW_HEIGHT };
}

export function pickLayerRow(layout: LayersLayout, point: Point): number | undefined {
  if (!containsPoint(layerRowsClip(layout), point)) return undefined;
  const index = Math.floor((point.y - layout.scroll.viewport.y + layout.scroll.offset) / LAYER_ROW_STRIDE);
  return index >= 0 && index < layout.rowCount && containsPoint(layerRowBounds(layout, index), point) ? index : undefined;
}

/** Front-first gap in the original list; the midpoint of each row splits before/after. */
export function pickLayerInsertion(layout: LayersLayout, point: Point): number | undefined {
  const viewport = layerRowsClip(layout);
  if (!containsPoint(viewport, point)) return undefined;
  const localY = point.y - viewport.y + layout.scroll.offset;
  return Math.max(0, Math.min(layout.rowCount,
    Math.floor((localY + LAYER_ROW_STRIDE - LAYER_ROW_HEIGHT / 2) / LAYER_ROW_STRIDE)));
}

/** Center a two-pixel insertion line in the gap, keeping it inside the clipped viewport. */
export function layerInsertionY(layout: LayersLayout, index: number): number {
  const { offset, contentHeight } = layout.scroll;
  const viewport = layout.rowClip;
  const gap = index <= 0 ? 0 : index >= layout.rowCount ? contentHeight : index * LAYER_ROW_STRIDE - LAYER_ROW_GAP / 2;
  const inset = Math.min(1, viewport.height / 2);
  return Math.max(viewport.y + inset, Math.min(viewport.y + viewport.height - inset, viewport.y + gap - offset));
}

/** Edge scrolling is in CSS pixels per second, independent of frame rate and camera zoom. */
export function layerDragScrollVelocity(layout: LayersLayout, point: Point): number {
  const { offset, maximum } = layout.scroll;
  const viewport = layerRowsClip(layout);
  if (!containsPoint(viewport, point) || maximum <= 0) return 0;
  const edge = Math.min(24, viewport.height / 2);
  if (edge <= 0) return 0;
  const fromTop = point.y - viewport.y;
  const fromBottom = viewport.y + viewport.height - point.y;
  if (fromTop < edge && offset > 0) return -320 * (1 - fromTop / edge);
  if (fromBottom < edge && offset < maximum) return 320 * (1 - fromBottom / edge);
  return 0;
}

/** Only materialize visible rows, including the partial row at either clip edge. */
export function visibleLayerRange(layout: LayersLayout): { first: number; end: number } {
  if (layout.rowClip.height <= 0) return { first: 0, end: 0 };
  const first = Math.min(layout.rowCount, Math.floor(layout.scroll.offset / LAYER_ROW_STRIDE));
  const end = Math.min(layout.rowCount, Math.ceil((layout.scroll.offset + layout.rowClip.height) / LAYER_ROW_STRIDE));
  return { first, end };
}
