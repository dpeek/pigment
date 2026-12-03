import type { Rect } from '../core/geometry.ts';
import { box, column, findLayout, layout, measureLayout, row } from '../core/layout.ts';
import { appSidebarBounds, SIDEBAR_GAP, SIDEBAR_PADDING } from '../app-layout.ts';
import { accordionContentBounds, accordionHeaderHeight } from '../ui/accordion-layout.ts';
import { inspectorLabelStyle } from '../ui/typography.ts';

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

const bodyGap = 4;

export function measureEditorPanelHeight(contentHeight: number, expanded = true): number {
  const headerHeight = accordionHeaderHeight(inspectorLabelStyle);
  return expanded ? headerHeight + bodyGap * 2 + contentHeight : headerHeight;
}

export function layoutEditorPanelHeader(panel: Rect): Rect {
  return { ...panel, height: Math.min(panel.height, accordionHeaderHeight(inspectorLabelStyle)) };
}

export function layoutEditorPanelBody(panel: Rect): Rect {
  const header = layoutEditorPanelHeader(panel);
  const content = accordionContentBounds(header, inspectorLabelStyle);
  const remaining = panel.height - header.height;
  return { ...content, y: header.y + header.height + Math.min(bodyGap, remaining),
    height: Math.max(0, remaining - bodyGap * 2) };
}

/** Stack both inspectors from the same layer count so their bounds never overlap. */
export function layoutEditorPanels(
  viewportWidth: number, viewportHeight: number, layerCount: number, detailHeight = Infinity, layersExpansion: number | boolean = 1,
): { layers: Rect; openLayersHeight: number; detail: Rect } {
  const sidebar = appSidebarBounds(viewportWidth, viewportHeight);
  const insetX = Math.min(SIDEBAR_PADDING, sidebar.width / 2);
  const insetY = Math.min(SIDEBAR_PADDING, sidebar.height / 2);
  const availableHeight = Math.max(0, sidebar.height - insetY * 2);
  const headerHeight = accordionHeaderHeight(inspectorLabelStyle);
  const gap = Math.min(SIDEBAR_GAP, Math.max(0, availableHeight - 2 * headerHeight));
  const detailHeaderHeight = Math.min(headerHeight, availableHeight / 2);
  const contentHeight = Math.max(0, layerCount * LAYER_ROW_STRIDE - LAYER_ROW_GAP);
  const desiredLayersHeight = measureEditorPanelHeight(LAYER_ORDER_HEIGHT + Math.min(224, Math.max(LAYER_ROW_HEIGHT, contentHeight)));
  // A detail row and its trailing content inset must fit, including the last row
  // at maximum scroll; each panel still scrolls independently on short windows.
  const roomForDetail = Math.max(measureEditorPanelHeight(LAYER_ORDER_HEIGHT), availableHeight - gap - measureEditorPanelHeight(40));
  const openLayersHeight = Math.min(desiredLayersHeight, availableHeight - gap - detailHeaderHeight, roomForDetail,
    Math.max(measureEditorPanelHeight(LAYER_ROW_HEIGHT + LAYER_ORDER_HEIGHT), Math.floor(availableHeight * 0.4)));
  const closedLayersHeight = Math.min(headerHeight, openLayersHeight);
  const layersHeight = closedLayersHeight + (openLayersHeight - closedLayersHeight) * Number(layersExpansion);
  const common = { x: sidebar.x + insetX, width: Math.max(0, sidebar.width - insetX * 2) };
  return {
    layers: { ...common, y: insetY, height: layersHeight }, openLayersHeight,
    detail: {
      ...common, y: insetY + layersHeight + gap,
      height: Math.min(Math.max(0, detailHeight), Math.max(0, availableHeight - layersHeight - gap)),
    },
  };
}
