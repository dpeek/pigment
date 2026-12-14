import {
  appToolbarFrame,
  layoutScreenNavigation,
  toolbarFrameScale,
} from "../app-layout.ts";
import {
  ACCORDION_PANEL_INSET,
  accordionHeaderHeight,
  isCompactAccordionViewport,
} from "../ui/accordion-layout.ts";
import {
  layoutSplitActionToolbarInFrame,
  type ActionToolbarGroup,
} from "../ui/action-toolbar-layout.ts";
import { resolveIconButtonSize } from "../ui/button-size.ts";
import { uiMetrics } from "../ui/metrics.ts";
import { inspectorLabelStyle, resolveTextStyle } from "../ui/typography.ts";

const gap = 8;
export { gap as EDITOR_PANEL_GAP };
const panelMaxWidth = 276;

/** The percentage has one stable width across the supported camera range. */
export function resolveZoomToolbarSize() {
  const { buttonSize } = resolveIconButtonSize();
  const resetWidth = buttonSize + 2 * resolveTextStyle("label").fontSize;
  return {
    resetWidth,
    width:
      2 * buttonSize +
      resetWidth +
      2 * uiMetrics.toolbarGap +
      2 * uiMetrics.toolbarPadding,
    height: buttonSize + 2 * uiMetrics.toolbarPadding,
  };
}

/** Panels share the right edge with zoom above and selection actions below. */
export function layoutEditorTopChrome(
  width: number,
  height: number,
  showBack = false,
) {
  const toolbarFrame = appToolbarFrame(width, height);
  const navigation = layoutScreenNavigation(
    width,
    height,
    toolbarFrame,
    showBack,
  ).bounds;
  const natural = resolveZoomToolbarSize();
  const maxScale = toolbarFrameScale(toolbarFrame);
  const right = toolbarFrame.x + toolbarFrame.width;
  const bottom = toolbarFrame.y + toolbarFrame.height;
  // Reserve a full toolbar row so changing the available actions never moves the panels.
  const actionRowTop = bottom - natural.height * maxScale;
  const besideNavigation =
    right - natural.width * maxScale >= navigation.x + navigation.width + gap;
  const zoomTop = besideNavigation
    ? toolbarFrame.y
    : Math.min(bottom, navigation.y + navigation.height + gap);
  const zoomScale = Math.min(
    maxScale,
    toolbarFrame.width / natural.width,
    Math.max(0, actionRowTop - gap - zoomTop) / natural.height,
  );
  const zoomBounds = {
    x: right - natural.width * zoomScale,
    y: zoomTop,
    width: natural.width * zoomScale,
    height: natural.height * zoomScale,
  };
  const panelWidth = Math.min(panelMaxWidth, toolbarFrame.width);
  const panelTop = Math.min(bottom, zoomTop + zoomBounds.height + gap);
  const panelViewport = {
    x: right - panelWidth,
    y: panelTop,
    width: panelWidth,
    height: Math.max(0, actionRowTop - gap - panelTop),
  };
  return { zoomBounds, toolbarFrame, panelViewport, navigation, actionRowTop };
}

/** Give mobile actions room to stack, then fit the inspectors above the occupied corners. */
export function layoutEditorActionToolbars<Action extends string>(
  width: number,
  height: number,
  modes: readonly ActionToolbarGroup<Action>[],
  actions: readonly ActionToolbarGroup<Action>[],
  options: { showBack?: boolean } = {},
) {
  const chrome = layoutEditorTopChrome(width, height, options.showBack);
  const { toolbarFrame, panelViewport } = chrome;
  const verticalActions = isCompactAccordionViewport(width);
  let actionFrame = toolbarFrame;
  if (verticalActions) {
    const bottom = toolbarFrame.y + toolbarFrame.height;
    const space = bottom - panelViewport.y;
    // Keep both accordion headers and a row of controls usable on shorter screens.
    const header =
      accordionHeaderHeight(inspectorLabelStyle) + 2 * ACCORDION_PANEL_INSET;
    const panelSpace = Math.min(
      2 * (header + 4 + 32) + 2 * gap,
      (space * 2) / 3,
    );
    const y = panelViewport.y + panelSpace;
    actionFrame = { ...toolbarFrame, y, height: bottom - y };
  }
  const toolbar = layoutSplitActionToolbarInFrame(actionFrame, modes, actions, {
    orientation: ["horizontal", verticalActions ? "vertical" : "horizontal"],
    maxScale: toolbarFrameScale(toolbarFrame),
  });
  if (verticalActions) {
    for (const panel of toolbar.panels) {
      if (
        panel.width > 0 &&
        panel.x + panel.width > panelViewport.x &&
        panel.x < panelViewport.x + panelViewport.width
      ) {
        panelViewport.height = Math.max(
          0,
          Math.min(panelViewport.height, panel.y - gap - panelViewport.y),
        );
      }
    }
  }
  return { ...chrome, toolbar };
}
