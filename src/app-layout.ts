import type { Rect } from './core/geometry.ts';
import { box, column, findLayout, layout } from './core/layout.ts';
import type { IconId } from './icons/index.ts';
import { uiMetrics } from './ui/metrics.ts';

export const APP_DOCK_WIDTH = 48;
export const APP_SIDEBAR_WIDTH = 300;
export const SIDEBAR_PADDING = 12;
export const SIDEBAR_GAP = 12;
export const SCREENS = ['editor', 'icons', 'components'] as const;
export type Screen = typeof SCREENS[number];
export const DOCK_ITEMS = SCREENS;
export type DockItem = typeof DOCK_ITEMS[number];

/** Screen overlays share full-canvas coordinates and reserve the dock on the left. */
export function appContentBounds(width: number, height: number): Rect {
  width = Number.isFinite(width) ? Math.max(0, width) : 0;
  height = Number.isFinite(height) ? Math.max(0, height) : 0;
  const x = Math.min(APP_DOCK_WIDTH, width);
  return { x, y: 0, width: width - x, height };
}

/** A persistent inspector column; the working area ends at its left edge. */
export function appSidebarBounds(width: number, height: number): Rect {
  const content = appContentBounds(width, height);
  const sidebarWidth = Math.min(APP_SIDEBAR_WIDTH, content.width);
  return { x: content.x + content.width - sidebarWidth, y: 0, width: sidebarWidth, height: content.height };
}

export function appWorkspaceBounds(width: number, height: number): Rect {
  const content = appContentBounds(width, height);
  return { ...content, width: Math.max(0, content.width - appSidebarBounds(width, height).width) };
}

export function layoutScreenNavigation(height: number) {
  const tree = column(DOCK_ITEMS.map((action) => box(action, { width: uiMetrics.controlHeight, height: uiMetrics.controlHeight })), {
    padding: (APP_DOCK_WIDTH - uiMetrics.controlHeight) / 2, gap: uiMetrics.toolbarGap,
  });
  const bounds = { x: 0, y: 0, width: APP_DOCK_WIDTH, height: Math.max(0, height) };
  const result = layout(tree, bounds);
  return { bounds, iconSize: uiMetrics.iconSize, buttons: DOCK_ITEMS.map((action) => {
    const icon: IconId = action;
    return { action, icon, ...findLayout(result, action).bounds };
  }) };
}
