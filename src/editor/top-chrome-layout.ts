import type { Rect } from '../core/geometry.ts';
import { appContentBounds, appNavigationContentBounds, appToolbarFrame, layoutScreenNavigation, toolbarFrameScale } from '../app-layout.ts';
import { resolveIconButtonSize } from '../ui/button-size.ts';
import { uiMetrics } from '../ui/metrics.ts';
import { resolveTextStyle } from '../ui/typography.ts';

const gap = 8;

/** The percentage has one stable width across the supported camera range. */
export function resolveZoomToolbarSize() {
  const { buttonSize } = resolveIconButtonSize();
  const resetWidth = buttonSize + 2 * resolveTextStyle('label').fontSize;
  return { resetWidth, width: 2 * buttonSize + resetWidth + 2 * uiMetrics.toolbarGap + 2 * uiMetrics.toolbarPadding,
    height: buttonSize + 2 * uiMetrics.toolbarPadding };
}

/** Base floating stack geometry is also shared by screens without camera controls. */
export function floatingPanelViewport(width: number, height: number): Rect {
  const canvas = appContentBounds(width, height);
  const margin = Math.min(canvas.width <= 420 ? 8 : 16, canvas.width / 2, canvas.height / 2);
  const panelWidth = Math.min(276, Math.max(0, canvas.width - 2 * margin));
  const x = canvas.width - margin - panelWidth;
  const navigation = layoutScreenNavigation(width, height).bounds;
  const y = x < navigation.x + navigation.width + gap ? appNavigationContentBounds(width, height).y : margin;
  const toolbarHeight = resolveIconButtonSize().buttonSize + 2 * uiMetrics.toolbarPadding;
  const bottom = Math.max(y, canvas.height - margin - (canvas.width < 552 ? toolbarHeight + gap : 0));
  return { x, y, width: panelWidth, height: bottom - y };
}

/** Reserve the zoom row around navigation and any host-specific fixed controls. */
export function layoutZoomToolbarBounds(
  width: number, height: number, toolbarFrame: Rect, obstacles: readonly Rect[] = [],
  navigation: Rect = layoutScreenNavigation(width, height, toolbarFrame).bounds,
): Rect {
  const natural = resolveZoomToolbarSize();
  const maxScale = toolbarFrameScale(toolbarFrame);
  const right = toolbarFrame.x + toolbarFrame.width;
  const besideNavigation = right - natural.width * maxScale >= navigation.x + navigation.width + gap;
  let top = besideNavigation ? toolbarFrame.y
    : Math.min(toolbarFrame.y + toolbarFrame.height, navigation.y + navigation.height + gap);
  const bottom = toolbarFrame.y + toolbarFrame.height - natural.height * maxScale - gap;
  const bounds = () => {
    const scale = Math.min(maxScale, toolbarFrame.width / natural.width, Math.max(0, bottom - top) / natural.height);
    return { x: right - natural.width * scale, y: top, width: natural.width * scale, height: natural.height * scale };
  };
  for (const obstacle of [...obstacles].sort((a, b) => a.y + a.height - b.y - b.height)) {
    const current = bounds();
    if (obstacle.width > 0 && obstacle.height > 0 && current.width > 0 && current.height > 0
      && current.x < obstacle.x + obstacle.width + gap && current.x + current.width > obstacle.x - gap
      && current.y < obstacle.y + obstacle.height + gap && current.y + current.height > obstacle.y - gap) {
      top = Math.min(toolbarFrame.y + toolbarFrame.height, obstacle.y + obstacle.height + gap);
    }
  }
  return bounds();
}

/** Zoom sits left of the stack, or above it when the app switcher needs that space. */
export function layoutEditorTopChrome(width: number, height: number): { panelViewport: Rect; zoomBounds: Rect; toolbarFrame: Rect } {
  const canvas = appContentBounds(width, height);
  const panels = floatingPanelViewport(width, height);
  const sidebar = canvas.width >= 552;
  const toolbarFrame = appToolbarFrame(width, height, sidebar ? panels : undefined);
  const zoomBounds = layoutZoomToolbarBounds(width, height, toolbarFrame);
  const panelTop = sidebar ? panels.y : Math.min(canvas.height,
    Math.max(panels.y, zoomBounds.y + zoomBounds.height + (zoomBounds.height > 0 ? gap : 0)));
  return { zoomBounds, toolbarFrame, panelViewport: { ...panels, y: panelTop, height: Math.max(0, panels.y + panels.height - panelTop) } };
}
