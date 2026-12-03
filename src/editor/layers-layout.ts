import type { Point, Rect } from '../core/geometry.ts';
import { containsPoint } from './toolbar-layout.ts';
import { layoutEditorPanels, layoutEditorPanelHeader, layoutEditorPanelBody, LAYER_ROW_HEIGHT, LAYER_ROW_GAP, LAYER_ROW_STRIDE, LAYER_ORDER_HEIGHT } from './panel-layout.ts';
import { layoutScrollContainer } from '../ui/scroll-container.ts';
import type { ScrollContainer } from '../ui/scroll-container.ts';
import type { OrderingAction } from './ordering.ts';

export { LAYER_ROW_HEIGHT, LAYER_ROW_GAP, LAYER_ROW_STRIDE } from './panel-layout.ts';

export type LayersLayout = {
  panel: Rect;
  header: Rect;
  orderingClip: Rect;
  orderingButtons: (Rect & { action: OrderingAction })[];
  scroll: ScrollContainer;
  rowClip: Rect;
  rowsWidth: number;
  rowCount: number;
};

export const LAYER_ORDER_ACTIONS: readonly OrderingAction[] = ['send-to-back', 'send-backward', 'bring-forward', 'bring-to-front'];
export const LAYER_ORDER_LABELS: Record<OrderingAction, string> = {
  'send-to-back': 'Send to back', 'send-backward': 'Send backward',
  'bring-forward': 'Bring forward', 'bring-to-front': 'Bring to front',
};

export function layerOrderShortcut(action: OrderingAction, apple: boolean): string {
  const bracket = action === 'send-to-back' || action === 'send-backward' ? '[' : ']';
  const extreme = action === 'send-to-back' || action === 'bring-to-front';
  return apple ? `${extreme ? '⇧' : ''}⌘${bracket}` : `Ctrl+${extreme ? 'Shift+' : ''}${bracket}`;
}

/** First sidebar panel with a fixed heading above its clipped row viewport. */
export function layoutLayers(viewportWidth: number, viewportHeight: number, rowCount: number, offset: number, expansion: number | boolean = 1): LayersLayout {
  const contentHeight = Math.max(0, rowCount * LAYER_ROW_STRIDE - LAYER_ROW_GAP);
  const { layers: panel, openLayersHeight } = layoutEditorPanels(viewportWidth, viewportHeight, rowCount, Infinity, expansion);
  const header = layoutEditorPanelHeader(panel);
  const body = layoutEditorPanelBody(expansion ? { ...panel, height: openLayersHeight } : panel);
  const bottom = panel.y + panel.height;
  const orderHeight = Math.min(LAYER_ORDER_HEIGHT, body.height);
  const orderingClip = { ...body, height: Math.max(0, Math.min(orderHeight, bottom - body.y)) };
  const gap = Math.min(4, body.width / 3);
  const buttonWidth = Math.max(0, (body.width - 3 * gap) / 4);
  const orderingButtons = LAYER_ORDER_ACTIONS.map((action, index) => ({
    action, x: body.x + index * (buttonWidth + gap), y: body.y, width: buttonWidth, height: 32,
  }));
  const viewport = { ...body, y: body.y + orderHeight, height: body.height - orderHeight };
  const scroll = layoutScrollContainer(viewport, contentHeight, offset);
  const rowClip = bottom >= viewport.y + viewport.height ? viewport : { ...viewport, height: Math.max(0, bottom - viewport.y) };
  return { panel, header, orderingClip, orderingButtons, scroll, rowClip, rowsWidth: Math.max(0, viewport.width - (scroll.track ? 12 : 0)), rowCount };
}

export function pickLayerOrderButton(layout: LayersLayout, point: Point): OrderingAction | undefined {
  return containsPoint(layout.orderingClip, point)
    ? layout.orderingButtons.find((button) => button.height <= layout.orderingClip.height && containsPoint(button, point))?.action : undefined;
}

export function layerRowBounds(layout: LayersLayout, index: number): Rect {
  // Uniform rows retain constant-time addressing, without building a tree for offscreen items.
  return { x: layout.scroll.viewport.x, y: layout.scroll.viewport.y + index * LAYER_ROW_STRIDE - layout.scroll.offset, width: layout.rowsWidth, height: LAYER_ROW_HEIGHT };
}

export function pickLayerRow(layout: LayersLayout, point: Point): number | undefined {
  if (!containsPoint(layout.rowClip, point) || point.x >= layout.scroll.viewport.x + layout.rowsWidth) return undefined;
  const index = Math.floor((point.y - layout.scroll.viewport.y + layout.scroll.offset) / LAYER_ROW_STRIDE);
  return index >= 0 && index < layout.rowCount && containsPoint(layerRowBounds(layout, index), point) ? index : undefined;
}

/** Front-first gap in the original list; the midpoint of each row splits before/after. */
export function pickLayerInsertion(layout: LayersLayout, point: Point): number | undefined {
  const viewport = { ...layout.rowClip, width: layout.rowsWidth };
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
  const viewport = layout.rowClip;
  if (!containsPoint({ ...viewport, width: layout.rowsWidth }, point) || maximum <= 0) return 0;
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
