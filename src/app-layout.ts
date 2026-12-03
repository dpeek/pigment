import type { Rect } from './core/geometry.ts';
import { box, column, findLayout, layout } from './core/layout.ts';
import type { IconId } from './icons/index.ts';
import { resolveIconButtonSize } from './ui/button-size.ts';
import { uiMetrics } from './ui/metrics.ts';

export const APP_DOCK_WIDTH = 48;
export const APP_SIDEBAR_WIDTH = 300;
export const SIDEBAR_PADDING = 12;
export const SIDEBAR_GAP = 12;
export const SCREENS = ['editor', 'icons', 'components'] as const;
export type Screen = typeof SCREENS[number];
export const DOCK_ITEMS = SCREENS;
export type DockItem = typeof DOCK_ITEMS[number];

const dockPadding = 8;
function dockWidth(buttonSize = resolveIconButtonSize().buttonSize): number {
  return Math.max(APP_DOCK_WIDTH, buttonSize + 2 * dockPadding);
}

/** Screen overlays share full-canvas coordinates and reserve the dock on the left. */
export function appContentBounds(width: number, height: number): Rect {
  width = Number.isFinite(width) ? Math.max(0, width) : 0;
  height = Number.isFinite(height) ? Math.max(0, height) : 0;
  const x = Math.min(dockWidth(), width);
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

/** Component navigation, live preview and inspector share the area beside the dock. */
export function layoutComponentWorkspace(width: number, height: number) {
  const content = appContentBounds(width, height);
  const shortLandscape = content.width >= 400 && content.height < 400;
  const stacked = content.width < 560 && !shortLandscape;
  const workspace = { ...content };
  let theme: Rect;
  if (stacked) {
    const themeHeight = Math.min(content.height, 272, Math.max(184, Math.round(0.4 * content.height)),
      Math.round(0.62 * content.height));
    workspace.height -= themeHeight;
    theme = { ...content, y: workspace.height, height: themeHeight };
  } else {
    const themeWidth = content.width < 560 ? 240 : APP_SIDEBAR_WIDTH;
    theme = { ...content, x: content.x + content.width - themeWidth, width: themeWidth };
    workspace.width -= theme.width;
  }

  const horizontal = stacked || workspace.width < 480;
  if (horizontal) {
    const navHeight = Math.min(16 + 32 * componentNavRows(workspace.width), Math.floor(workspace.height / 2));
    return { navigation: { ...workspace, height: navHeight },
      preview: { ...workspace, y: navHeight, height: workspace.height - navHeight }, theme, horizontal };
  }
  const navWidth = 176;
  return { navigation: { ...workspace, width: navWidth },
    preview: { ...workspace, x: workspace.x + navWidth, width: workspace.width - navWidth }, theme, horizontal };
}

/** Wrap the catalog destinations above the preview when horizontal space is limited. */
export function componentNavRows(width: number): number {
  if (width < 200) return 3;
  return width < 300 ? 2 : 1;
}

export function layoutScreenNavigation(height: number) {
  const { buttonSize } = resolveIconButtonSize();
  const bounds = { x: 0, y: 0, width: dockWidth(buttonSize), height: Math.max(0, height) };
  const preferredHeight = 2 * dockPadding + DOCK_ITEMS.length * buttonSize + (DOCK_ITEMS.length - 1) * uiMetrics.toolbarGap;
  const scale = Math.min(1, bounds.height / preferredHeight);
  const size = buttonSize * scale;
  const tree = column(DOCK_ITEMS.map((action) => box(action, { width: size, height: size })), {
    padding: { top: dockPadding * scale, left: (bounds.width - size) / 2 }, gap: uiMetrics.toolbarGap * scale,
  });
  const result = layout(tree, bounds);
  return { bounds, buttons: DOCK_ITEMS.map((action) => {
    const icon: IconId = action;
    return { action, icon, ...findLayout(result, action).bounds };
  }) };
}
