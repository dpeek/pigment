import type { Rect } from '../core/geometry.ts';
import { box, column, findLayout, layout, measureLayout, row } from '../core/layout.ts';
import { layoutToolbar } from './toolbar-layout.ts';

/** Shared fixed heading, padded body, and bottom inset for the two top panels. */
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

/** Independent top panels share the available width and leave room for the toolbar. */
export function layoutTopPanel(
  viewportWidth: number, viewportHeight: number, side: 'left' | 'right', desiredHeight: number,
): Rect {
  const margin = viewportWidth <= 420 ? 8 : 16;
  const width = Math.min(220, Math.max(0, (viewportWidth - margin * 3) / 2));
  const toolbar = layoutToolbar(viewportWidth, viewportHeight).panel;
  return {
    x: side === 'left' ? margin : Math.max(margin, viewportWidth - margin - width),
    y: margin, width,
    height: Math.min(desiredHeight, Math.max(0, toolbar.y - margin * 2)),
  };
}
