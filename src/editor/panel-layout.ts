import { appToolbarFrame } from '../app-layout.ts';
import type { Point, Rect } from '../core/geometry.ts';
import { box, column, findLayout, layout, measureLayout, row } from '../core/layout.ts';
import { ACCORDION_PANEL_INSET, accordionHeaderHeight, insetAccordionPanel, isCompactAccordionViewport, layoutAccordionPopover } from '../ui/accordion-layout.ts';
import { layoutScrollContainer } from '../ui/scroll-container.ts';
import { inspectorLabelStyle } from '../ui/typography.ts';
import { containsPoint, layoutToolbar, type ToolbarAvailability } from './toolbar-layout.ts';

export const LAYER_ROW_HEIGHT = 32;
export const LAYER_ROW_GAP = 2;
export const LAYER_ROW_STRIDE = LAYER_ROW_HEIGHT + LAYER_ROW_GAP;
export const EDITOR_PANEL_GAP = 8;

/** Floating inspectors clear the navigation, zoom controls, and bottom toolbars. */
export function editorPanelViewport(width: number, height: number, state?: ToolbarAvailability): Rect {
  return layoutToolbar(width, height, state).panelViewport;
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
  viewport = editorPanelViewport(viewportWidth, viewportHeight),
) {
  const availableHeight = viewport.height;
  const headerHeight = measureEditorPanelHeight(0, false);
  const gap = Math.min(EDITOR_PANEL_GAP, Math.max(0, availableHeight - 2 * headerHeight));
  const detailHeaderHeight = Math.min(headerHeight, availableHeight / 2);
  const contentHeight = Math.max(LAYER_ROW_HEIGHT, layerCount * LAYER_ROW_STRIDE - LAYER_ROW_GAP);
  if (isCompactAccordionViewport(viewportWidth)) {
    const size = Math.min(viewport.width, detailHeaderHeight);
    const square = { x: viewport.x + viewport.width - size, y: viewport.y, width: size, height: size };
    const frame = appToolbarFrame(viewportWidth, viewportHeight);
    return { layers: square, detail: { ...square, y: square.y + size + gap }, openLayersHeight: measureEditorPanelHeight(contentHeight),
      popoverViewport: { ...viewport, x: frame.x, width: Math.max(0, viewport.x + viewport.width - frame.x) } };
  }
  // A detail row and its trailing content inset must fit, including the last row
  // at maximum scroll; each panel still scrolls independently on short windows.
  const desiredLayersHeight = measureEditorPanelHeight(Math.min(224, contentHeight));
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

/** The compact trigger stays in the rail. Its controls use the floating surface beside it. */
export function layoutEditorDisclosure(openPanel: Rect, expansion: number, desiredHeight: number, popoverViewport?: Rect) {
  const closedHeight = Math.min(openPanel.height, measureEditorPanelHeight(0, false));
  const panel = popoverViewport ? openPanel : { ...openPanel, height: closedHeight + (openPanel.height - closedHeight) * expansion };
  const contentPanel = popoverViewport ? layoutAccordionPopover(panel, popoverViewport, desiredHeight) : openPanel;
  const popover = popoverViewport && expansion > 0 ? contentPanel : undefined;
  return { panel, popover, header: layoutEditorPanelHeader(panel),
    viewport: layoutEditorPanelBody(contentPanel), body: layoutEditorPanelBody(popover ?? panel) };
}

export function editorPanelHit(current: { panel: Rect; popover?: Rect }, point: Point): boolean {
  return containsPoint(current.panel, point) || !!current.popover && containsPoint(current.popover, point);
}

/** Reserve an unoccupied touch target around the scrollbar in a compact popover. */
export function layoutEditorPanelScroll(viewport: Rect, contentHeight: number, offset: number, compact: boolean) {
  const scroll = layoutScrollContainer(viewport, contentHeight, offset);
  if (compact && scroll.track && scroll.thumb) {
    const width = Math.min(24, Math.max(scroll.track.width, viewport.width / 4));
    scroll.track = { ...scroll.track, x: viewport.x + viewport.width - width, width };
    scroll.thumb = { ...scroll.thumb, x: scroll.track.x + (width - scroll.thumb.width) / 2 };
  }
  return { scroll, contentWidth: Math.max(0, viewport.width - (scroll.track ? scroll.track.width + 4 : 0)) };
}
