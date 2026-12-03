import type { Rect } from './core/geometry.ts';
import type { IconId } from './icons/index.ts';
import { resolveIconButtonSize } from './ui/button-size.ts';
import { resolveListRowSize } from './ui/list-row-layout.ts';
import { uiMetrics } from './ui/metrics.ts';
import { inspectorLabelStyle } from './ui/typography.ts';
import { layoutActionToolbarAtCorner } from './ui/action-toolbar-layout.ts';

export const APP_SIDEBAR_WIDTH = 300;
export const SIDEBAR_PADDING = 12;
export const SIDEBAR_GAP = 12;
export const SCREENS = ['editor', 'icons', 'components'] as const;
export type Screen = typeof SCREENS[number];
export const DOCK_ITEMS = SCREENS;
export type DockItem = Screen | 'back';

/** Floating navigation leaves the full canvas available to each screen. */
export function appContentBounds(width: number, height: number): Rect {
  return { x: 0, y: 0,
    width: Number.isFinite(width) ? Math.max(0, width) : 0,
    height: Number.isFinite(height) ? Math.max(0, height) : 0 };
}

/** Inset alignment frame for floating chrome; the canvas itself remains full-size. */
export function appToolbarFrame(width: number, height: number, inspector?: Rect, placement: 'right' | 'bottom' = 'right'): Rect {
  const viewport = appContentBounds(width, height);
  const margin = Math.min(viewport.width <= 420 ? 8 : 16, viewport.width / 2, viewport.height / 2);
  const right = Math.max(margin, Math.min(viewport.width - margin,
    inspector && placement === 'right' ? inspector.x - 8 : Infinity));
  const bottom = Math.max(margin, Math.min(viewport.height - margin,
    inspector && placement === 'bottom' ? inspector.y - 8 : Infinity));
  return { x: margin, y: margin, width: right - margin, height: bottom - margin };
}

/** Top and bottom corner controls share the available height in short windows. */
export function toolbarFrameScale(frame: Rect): number {
  const height = resolveIconButtonSize().buttonSize + 2 * uiMetrics.toolbarPadding;
  return Math.min(1, Math.max(0, frame.height - 8) / (2 * height));
}

/** The app switcher shares the floating toolbars' sizing and contiguous hit cells. */
export function layoutScreenNavigation(width: number, height: number, frame = appToolbarFrame(width, height), showBack = false) {
  const actions: readonly DockItem[] = showBack ? ['back'] : SCREENS;
  const current = layoutActionToolbarAtCorner(frame, [{ actions, gapBefore: 0 }], 'top-left', {}, toolbarFrameScale(frame));
  return { bounds: current.panel, buttons: current.buttons.map((button) => ({ ...button, icon: button.action as IconId })), iconSize: current.iconSize };
}

/** Browsing screens reserve a header band so content never sits under the switcher. */
export function appNavigationContentBounds(width: number, height: number): Rect {
  const content = appContentBounds(width, height);
  const { bounds } = layoutScreenNavigation(width, height);
  const y = Math.min(content.height, bounds.y + bounds.height + 12);
  return { ...content, y, height: content.height - y };
}

/** Editor chrome floats over a canvas that spans the whole window. */
export function appWorkspaceBounds(width: number, height: number): Rect {
  return appContentBounds(width, height);
}

/** Floating component list, live preview and theme inspector share a responsive workspace. */
export function layoutComponentWorkspace(width: number, height: number) {
  const content = appContentBounds(width, height);
  const navContent = appNavigationContentBounds(width, height);
  const switcher = layoutScreenNavigation(width, height).bounds;
  const rowHeight = resolveListRowSize(inspectorLabelStyle).height;
  const shortLandscape = content.width >= 400 && content.height < 400;
  const stacked = content.width < 560 && !shortLandscape;
  const workspace = { ...content };
  let theme: Rect;
  if (stacked) {
    // Reserve the switcher and picker first, then keep at least half the remainder for the preview.
    const themeHeight = Math.min(272, Math.max(184, Math.round(0.4 * content.height)),
      Math.max(0, content.height - navContent.y - rowHeight - 12) / 2);
    workspace.height -= themeHeight;
    theme = { ...content, y: workspace.height, height: themeHeight };
  } else {
    const themeWidth = Math.min(content.width, content.width < 560 ? 240 : APP_SIDEBAR_WIDTH);
    workspace.width -= themeWidth;
    const y = workspace.width < switcher.x + switcher.width + SIDEBAR_GAP ? navContent.y : 0;
    theme = { x: workspace.width, y, width: themeWidth, height: content.height - y };
  }

  const top = Math.min(workspace.height, navContent.y);
  const themeMargin = Math.min(content.width <= 420 ? 8 : 16, theme.width / 2, theme.height / 2);
  const themeWidth = Math.min(276, Math.max(0, theme.width - themeMargin - Math.min(8, themeMargin)));
  const themeViewport = { x: theme.x + theme.width - themeMargin - themeWidth, y: theme.y + themeMargin,
    width: themeWidth, height: Math.max(0, theme.height - 2 * themeMargin) };
  const toolbarFrame = appToolbarFrame(width, height, themeViewport, stacked ? 'bottom' : 'right');
  const navigationViewport = { ...workspace, y: top, height: workspace.height - top };
  const margin = Math.min(switcher.x, workspace.width / 2);
  const navigationWidth = Math.min(176, Math.max(0, workspace.width - 2 * margin));
  const horizontal = stacked || workspace.width < 480 || navigationViewport.height < 32 + 16 + rowHeight * 5 + 4 * 4;
  const navigation = { x: margin, y: top, width: navigationWidth,
    height: Math.min(navigationViewport.height, horizontal ? rowHeight : 32 + 16 + rowHeight * 5 + 4 * 4) };
  if (horizontal) {
    const y = Math.min(workspace.height, navigation.y + navigation.height + 12);
    return { navigation, preview: { ...workspace, y, height: workspace.height - y }, theme, themeViewport, toolbarFrame, horizontal, navigationViewport };
  }
  const x = navigation.x + navigation.width + 12;
  return { navigation, preview: { x, y: top, width: Math.max(0, workspace.width - x), height: workspace.height - top },
    theme, themeViewport, toolbarFrame, horizontal, navigationViewport };
}
