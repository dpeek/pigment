import type { Rect } from '../core/geometry.ts';
import { box, column, findLayout, layout, measureLayout, row } from '../core/layout.ts';
import { appSidebarBounds, SIDEBAR_GAP, SIDEBAR_PADDING } from '../app-layout.ts';

export const LAYER_ROW_HEIGHT = 32;
export const LAYER_ROW_GAP = 2;
export const LAYER_ROW_STRIDE = LAYER_ROW_HEIGHT + LAYER_ROW_GAP;
export const LAYER_ORDER_HEIGHT = 36;

/** Shared fixed heading, padded body, and bottom inset for sidebar panels. */
function panelContent(contentHeight: number, headerHeight = 32, inset = 8) {
  return column([
    box('heading', { width: 'fill', height: headerHeight }),
    row([
      box('body', { width: 'fill', height: 'fill', intrinsic: { width: 0, height: contentHeight } }),
    ], { width: 'fill', height: 'fill', padding: { left: inset, right: inset } }),
  ], { padding: { bottom: 8 } });
}

export function measureTopPanelHeight(contentHeight: number): number {
  return measureLayout(panelContent(contentHeight)).height;
}

export function layoutTopPanelBody(panel: Rect): Rect {
  const tree = panelContent(0, Math.min(32, panel.height), Math.min(8, panel.width / 2));
  return findLayout(layout(tree, panel), 'body').bounds;
}

/** Stack both inspectors from the same layer count so their bounds never overlap. */
export function layoutEditorPanels(
  viewportWidth: number, viewportHeight: number, layerCount: number, detailHeight = Infinity,
): { layers: Rect; detail: Rect } {
  const sidebar = appSidebarBounds(viewportWidth, viewportHeight);
  const insetX = Math.min(SIDEBAR_PADDING, sidebar.width / 2);
  const insetY = Math.min(SIDEBAR_PADDING, sidebar.height / 2);
  const availableHeight = Math.max(0, sidebar.height - insetY * 2);
  const contentHeight = Math.max(0, layerCount * LAYER_ROW_STRIDE - LAYER_ROW_GAP);
  const desiredLayersHeight = measureTopPanelHeight(LAYER_ORDER_HEIGHT + Math.min(224, Math.max(LAYER_ROW_HEIGHT, contentHeight)));
  // A detail row and its trailing content inset must fit, including the last row
  // at maximum scroll; each panel still scrolls independently on short windows.
  const roomForDetail = Math.max(measureTopPanelHeight(LAYER_ORDER_HEIGHT), availableHeight - SIDEBAR_GAP - measureTopPanelHeight(40));
  const layersHeight = Math.min(desiredLayersHeight, availableHeight, roomForDetail,
    Math.max(72 + LAYER_ORDER_HEIGHT, Math.floor(availableHeight * 0.4)));
  const gap = Math.min(SIDEBAR_GAP, Math.max(0, availableHeight - layersHeight));
  const common = { x: sidebar.x + insetX, width: Math.max(0, sidebar.width - insetX * 2) };
  return {
    layers: { ...common, y: insetY, height: layersHeight },
    detail: {
      ...common, y: insetY + layersHeight + gap,
      height: Math.min(Math.max(0, detailHeight), Math.max(0, availableHeight - layersHeight - gap)),
    },
  };
}
