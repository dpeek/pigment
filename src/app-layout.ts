import type { Rect } from "./core/geometry.ts";
import type { IconId } from "./icons/index.ts";
import { resolveIconButtonSize } from "./ui/button-size.ts";
import {
  ACCORDION_PANEL_INSET,
  accordionHeaderHeight,
  isCompactAccordionViewport,
} from "./ui/accordion-layout.ts";
import { resolveSelectSize } from "./ui/select-layout.ts";
import { uiMetrics } from "./ui/metrics.ts";
import { inspectorLabelStyle } from "./ui/typography.ts";
import { layoutActionToolbarAtCorner } from "./ui/action-toolbar-layout.ts";

export const APP_SIDEBAR_WIDTH = 300;
export const SIDEBAR_PADDING = 12;
export const SIDEBAR_GAP = 12;
export const SCREENS = ["editor", "icons", "components", "text"] as const;
export type Screen = (typeof SCREENS)[number];
export const DOCK_ITEMS = SCREENS;
export type DockItem = Screen | "back";

/** Floating navigation leaves the full canvas available to each screen. */
export function appContentBounds(width: number, height: number): Rect {
  return {
    x: 0,
    y: 0,
    width: Number.isFinite(width) ? Math.max(0, width) : 0,
    height: Number.isFinite(height) ? Math.max(0, height) : 0,
  };
}

/** Inset alignment frame for floating chrome; the canvas itself remains full-size. */
export function appToolbarFrame(
  width: number,
  height: number,
  inspector?: Rect,
  placement: "right" | "bottom" = "right",
): Rect {
  const viewport = appContentBounds(width, height);
  const margin = Math.min(
    viewport.width <= 420 ? 8 : 16,
    viewport.width / 2,
    viewport.height / 2,
  );
  const right = Math.max(
    margin,
    Math.min(
      viewport.width - margin,
      inspector && placement === "right" ? inspector.x - 8 : Infinity,
    ),
  );
  const bottom = Math.max(
    margin,
    Math.min(
      viewport.height - margin,
      inspector && placement === "bottom" ? inspector.y - 8 : Infinity,
    ),
  );
  return {
    x: margin,
    y: margin,
    width: right - margin,
    height: bottom - margin,
  };
}

/** Top and bottom corner controls share the available height in short windows. */
export function toolbarFrameScale(frame: Rect): number {
  const height =
    resolveIconButtonSize().buttonSize + 2 * uiMetrics.toolbarPadding;
  return Math.min(1, Math.max(0, frame.height - 8) / (2 * height));
}

/** The app switcher shares the floating toolbars' sizing and contiguous hit cells. */
export function layoutScreenNavigation(
  width: number,
  height: number,
  frame = appToolbarFrame(width, height),
  showBack = false,
) {
  const actions: readonly DockItem[] = showBack ? ["back"] : SCREENS;
  const current = layoutActionToolbarAtCorner(
    frame,
    [{ actions, gapBefore: 0 }],
    "top-left",
    {},
    toolbarFrameScale(frame),
  );
  return {
    bounds: current.panel,
    buttons: current.buttons.map((button) => ({
      ...button,
      icon: button.action as IconId,
    })),
    iconSize: current.iconSize,
  };
}

/** Browsing screens reserve a header band so content never sits under the switcher. */
export function appNavigationContentBounds(
  width: number,
  height: number,
): Rect {
  const content = appContentBounds(width, height);
  const { bounds } = layoutScreenNavigation(width, height);
  const y = Math.min(content.height, bounds.y + bounds.height + 12);
  return { ...content, y, height: content.height - y };
}

/** Editor chrome floats over a canvas that spans the whole window. */
export function appWorkspaceBounds(width: number, height: number): Rect {
  return appContentBounds(width, height);
}

export function componentPreviewContent(viewport: Pick<Rect, "x" | "width">) {
  const margin = Math.min(viewport.width / 4, viewport.width < 480 ? 16 : 28);
  const width = Math.min(960, viewport.width - 2 * margin);
  return { left: viewport.x + (viewport.width - width) / 2, margin, width };
}

/** A page picker sits above the preview. Compact theme controls occupy a single rail. */
export function layoutComponentWorkspace(width: number, height: number) {
  const content = appContentBounds(width, height);
  const frame = appToolbarFrame(width, height);
  const compact = isCompactAccordionViewport(content.width);
  const sidebarWidth = Math.min(APP_SIDEBAR_WIDTH, content.width);
  const workspaceWidth = compact ? content.width : content.width - sidebarWidth;
  const margin = frame.x;
  const themeWidth = Math.min(
    276,
    Math.max(0, sidebarWidth - margin - Math.min(8, margin)),
  );
  let theme = {
    x: workspaceWidth,
    y: 0,
    width: sidebarWidth,
    height: content.height,
  };
  let themeViewport = {
    x: content.width - margin - themeWidth,
    y: margin,
    width: themeWidth,
    height: Math.max(0, content.height - 2 * margin),
  };
  const toolbarFrame = compact
    ? frame
    : appToolbarFrame(width, height, themeViewport);
  const switcher = layoutScreenNavigation(width, height, toolbarFrame).bounds;
  const switcherBottom = switcher.y + switcher.height;
  const toolbarHeight =
    (resolveIconButtonSize().buttonSize + 2 * uiMetrics.toolbarPadding) *
    toolbarFrameScale(toolbarFrame);
  const historyTop = toolbarFrame.y + toolbarFrame.height - toolbarHeight;
  const contentTop = Math.min(content.height, switcherBottom + SIDEBAR_GAP);
  if (compact) {
    const natural =
      accordionHeaderHeight(inspectorLabelStyle) + 2 * ACCORDION_PANEL_INSET;
    const right = frame.x + frame.width;
    const y =
      right - natural >= switcher.x + switcher.width + 8
        ? frame.y
        : Math.min(content.height, switcherBottom + 8);
    const room = Math.max(0, historyTop - 8 - y);
    const gap = Math.min(8, room / 5);
    const size = Math.min(natural, frame.width, (room - 2 * gap) / 3);
    theme = themeViewport = {
      x: right - size,
      y,
      width: size,
      height: 3 * size + 2 * gap,
    };
  }
  const page = componentPreviewContent({ x: 0, width: workspaceWidth });
  const select = resolveSelectSize();
  const navigationRight = compact
    ? Math.max(page.left, theme.x - 8)
    : workspaceWidth;
  const navigationViewport = {
    x: 0,
    y: contentTop,
    width: navigationRight,
    height: Math.max(0, historyTop - contentTop),
  };
  const fieldHeight = Math.min(select.height, navigationViewport.height);
  const pickerWidth = Math.min(
    11 * select.iconSize,
    page.width,
    navigationRight - page.left,
  );
  // Keep the first preview controls clear of the rail, even after scrolling.
  const top = Math.min(
    content.height,
    compact
      ? Math.max(contentTop, theme.y + theme.height - fieldHeight)
      : contentTop,
  );
  const navigation = {
    x: page.left,
    y: top,
    width: pickerWidth,
    height: Math.min(fieldHeight, Math.max(0, historyTop - top)),
  };
  const y = navigation.y + navigation.height;
  return {
    navigation,
    navigationViewport,
    preview: { x: 0, y, width: workspaceWidth, height: content.height - y },
    theme,
    themeViewport,
    toolbarFrame,
  };
}
