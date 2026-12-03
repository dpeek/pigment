import type { Rect } from '../core/geometry.ts';
import { box, column, findLayout, layout, measureLayout, row } from '../core/layout.ts';
import { ACCORDION_PANEL_INSET, accordionHeaderHeight, insetAccordionPanel } from '../ui/accordion-layout.ts';
import { inspectorLabelStyle } from '../ui/typography.ts';
import { layoutEditorTopChrome } from './top-chrome-layout.ts';

export const LAYER_ROW_HEIGHT = 32;
export const LAYER_ROW_GAP = 2;
export const LAYER_ROW_STRIDE = LAYER_ROW_HEIGHT + LAYER_ROW_GAP;
export const EDITOR_PANEL_GAP = 8;

/** Floating inspectors clear the navigation, zoom controls, and bottom toolbars. */
export function editorPanelViewport(width: number, height: number): Rect {
  return layoutEditorTopChrome(width, height).panelViewport;
}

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
  return 2 * ACCORDION_PANEL_INSET + headerHeight + (expanded ? bodyGap + contentHeight : 0);
}

export function layoutEditorPanelHeader(panel: Rect): Rect {
  const inner = insetAccordionPanel(panel);
  return { ...inner, height: Math.min(inner.height, accordionHeaderHeight(inspectorLabelStyle)) };
}

export function layoutEditorPanelBody(panel: Rect): Rect {
  const inner = insetAccordionPanel(panel);
  const header = layoutEditorPanelHeader(panel);
  const remaining = inner.height - header.height;
  return { ...header, y: header.y + header.height + Math.min(bodyGap, remaining),
    height: Math.max(0, remaining - bodyGap) };
}

/** Stack floating inspectors from the same layer count so their bounds never overlap. */
export function layoutEditorPanels(
  viewportWidth: number, viewportHeight: number, layerCount: number, detailHeight = Infinity, layersExpansion: number | boolean = 1,
): { layers: Rect; openLayersHeight: number; detail: Rect } {
  const viewport = editorPanelViewport(viewportWidth, viewportHeight);
  const availableHeight = viewport.height;
  const headerHeight = measureEditorPanelHeight(0, false);
  const gap = Math.min(EDITOR_PANEL_GAP, Math.max(0, availableHeight - 2 * headerHeight));
  const detailHeaderHeight = Math.min(headerHeight, availableHeight / 2);
  const contentHeight = Math.max(0, layerCount * LAYER_ROW_STRIDE - LAYER_ROW_GAP);
  const desiredLayersHeight = measureEditorPanelHeight(Math.min(224, Math.max(LAYER_ROW_HEIGHT, contentHeight)));
  // A detail row and its trailing content inset must fit, including the last row
  // at maximum scroll; each panel still scrolls independently on short windows.
  const roomForDetail = Math.max(measureEditorPanelHeight(0), availableHeight - gap - measureEditorPanelHeight(40));
  const openLayersHeight = Math.min(desiredLayersHeight, availableHeight - gap - detailHeaderHeight, roomForDetail,
    Math.max(measureEditorPanelHeight(LAYER_ROW_HEIGHT), Math.floor(availableHeight * 0.4)));
  const closedLayersHeight = Math.min(headerHeight, openLayersHeight);
  const layersHeight = closedLayersHeight + (openLayersHeight - closedLayersHeight) * Number(layersExpansion);
  const common = { x: viewport.x, width: viewport.width };
  return {
    layers: { ...common, y: viewport.y, height: layersHeight }, openLayersHeight,
    detail: {
      ...common, y: viewport.y + layersHeight + gap,
      height: Math.min(Math.max(0, detailHeight), Math.max(0, availableHeight - layersHeight - gap)),
    },
  };
}
