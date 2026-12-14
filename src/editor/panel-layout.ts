import { intersectRects, type Point, type Rect } from "../core/geometry.ts";
import {
  box,
  column,
  findLayout,
  layout,
  measureLayout,
  row,
  type LayoutNode,
} from "../core/layout.ts";
import {
  ACCORDION_PANEL_INSET,
  accordionHeaderHeight,
  insetAccordionPanel,
  layoutAccordionPopover,
} from "../ui/accordion-layout.ts";
import { layoutScrollContainer } from "../ui/scroll-container.ts";
import { inspectorLabelStyle } from "../ui/typography.ts";
import { containsPoint, type EditorSidebarBounds } from "./toolbar-layout.ts";
import { EDITOR_PANEL_GAP } from "./top-chrome-layout.ts";
export { EDITOR_PANEL_GAP } from "./top-chrome-layout.ts";

export const LAYER_ROW_HEIGHT = 32;
export const LAYER_ROW_GAP = 2;
export const LAYER_ROW_STRIDE = LAYER_ROW_HEIGHT + LAYER_ROW_GAP;

/** Shared fixed heading, padded body, and bottom inset for sidebar panels. */
function panelContent(contentHeight: number, headerHeight = 32, inset = 8) {
  return column(
    [
      box("heading", { width: "fill", height: headerHeight }),
      row(
        [
          box("body", {
            width: "fill",
            height: "fill",
            intrinsic: { width: 0, height: contentHeight },
          }),
        ],
        {
          width: "fill",
          height: "fill",
          padding: { left: inset, right: inset },
        },
      ),
    ],
    { padding: { bottom: 8 } },
  );
}

export function measureTopPanelHeight(contentHeight: number): number {
  return measureLayout(panelContent(contentHeight)).height;
}

export function layoutTopPanelBody(panel: Rect): Rect {
  const tree = panelContent(
    0,
    Math.min(32, panel.height),
    Math.min(8, panel.width / 2),
  );
  return findLayout(layout(tree, panel), "body").bounds;
}

const bodyGap = 4;

export function measureEditorPanelHeight(
  contentHeight: number,
  expanded = true,
): number {
  const headerHeight = accordionHeaderHeight(inspectorLabelStyle);
  return (
    2 * ACCORDION_PANEL_INSET +
    headerHeight +
    (expanded ? bodyGap + contentHeight : 0)
  );
}

export function layoutEditorPanelHeader(panel: Rect): Rect {
  const inner = insetAccordionPanel(panel);
  return {
    ...inner,
    height: Math.min(inner.height, accordionHeaderHeight(inspectorLabelStyle)),
  };
}

export function layoutEditorPanelBody(panel: Rect): Rect {
  const inner = insetAccordionPanel(panel);
  const header = layoutEditorPanelHeader(panel);
  const remaining = inner.height - header.height;
  return {
    ...header,
    y: header.y + header.height + Math.min(bodyGap, remaining),
    height: Math.max(0, remaining - bodyGap),
  };
}

/** Size either sidebar to its contents until it reaches its toolbar clearance. */
export function layoutEditorSidebar(
  bounds: EditorSidebarBounds,
  side: "left" | "right",
  contentHeight: number,
  expansion: number,
) {
  const available =
    side === "left" ? bounds.layersViewport : bounds.panelViewport;
  const { popoverViewport } = bounds;
  const desiredHeight = measureEditorPanelHeight(contentHeight);
  const headerHeight = measureEditorPanelHeight(0, false);
  const openPanel = {
    ...available,
    height: Math.min(available.height, desiredHeight),
  };
  const closedHeight = Math.min(openPanel.height, headerHeight);
  const size = Math.min(closedHeight, available.width);
  const panel = popoverViewport
    ? {
        ...available,
        x: side === "left" ? available.x : available.x + available.width - size,
        width: size,
        height: size,
      }
    : {
        ...openPanel,
        height: closedHeight + (openPanel.height - closedHeight) * expansion,
      };
  const contentPanel = popoverViewport
    ? layoutAccordionPopover(panel, popoverViewport, desiredHeight)
    : openPanel;
  const popover = popoverViewport && expansion > 0 ? contentPanel : undefined;
  return {
    panel,
    popover,
    header: layoutEditorPanelHeader(panel),
    viewport: layoutEditorPanelBody(contentPanel),
    body: layoutEditorPanelBody(popover ?? panel),
  };
}

export function editorPanelHit(
  current: { panel: Rect; popover?: Rect },
  point: Point,
): boolean {
  return (
    containsPoint(current.panel, point) ||
    (!!current.popover && containsPoint(current.popover, point))
  );
}

/** Reserve an unoccupied touch target around the scrollbar in a compact popover. */
export function layoutEditorPanelScroll(
  viewport: Rect,
  contentHeight: number,
  offset: number,
  compact: boolean,
) {
  const scroll = layoutScrollContainer(viewport, contentHeight, offset);
  if (compact && scroll.track && scroll.thumb) {
    const width = Math.min(
      24,
      Math.max(scroll.track.width, viewport.width / 4),
    );
    scroll.track = {
      ...scroll.track,
      x: viewport.x + viewport.width - width,
      width,
    };
    scroll.thumb = {
      ...scroll.thumb,
      x: scroll.track.x + (width - scroll.thumb.width) / 2,
    };
  }
  return {
    scroll,
    contentWidth: Math.max(
      0,
      viewport.width - (scroll.track ? scroll.track.width + 4 : 0),
    ),
  };
}

/** Component details sit above Properties and leave space for its header and first row. */
export function layoutComponentInspector(
  bounds: EditorSidebarBounds,
  offset: number,
  expansion: number,
  tree: LayoutNode,
  fieldHeight: number,
) {
  const available = bounds.panelViewport;
  const minimum = measureEditorPanelHeight(0, false);
  const reserve =
    measureEditorPanelHeight(fieldHeight, true) + EDITOR_PANEL_GAP;
  const height = Math.max(
    0,
    Math.min(available.height, Math.max(minimum, available.height - reserve)),
  );
  const contentHeight = measureLayout(tree).height;
  const sidebar = layoutEditorSidebar(
    { ...bounds, panelViewport: { ...available, height } },
    "right",
    contentHeight,
    expansion,
  );
  const { scroll, contentWidth } = layoutEditorPanelScroll(
    sidebar.viewport,
    contentHeight,
    offset,
    !!bounds.popoverViewport,
  );
  const clip = intersectRects(
    { ...scroll.viewport, width: contentWidth },
    sidebar.body,
  );
  const content = layout(tree, {
    x: scroll.viewport.x,
    y: scroll.viewport.y - scroll.offset,
    width: contentWidth,
    height: contentHeight,
  });
  return {
    ...sidebar,
    clip,
    scroll,
    content,
    bounds: (id: string) => findLayout(content, id).bounds,
  };
}
