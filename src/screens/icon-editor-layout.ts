import type { Point, Rect } from "../core/geometry.ts";
import { DEFAULT_CAMERA, worldToScreen, type Camera } from "../core/camera.ts";
import { appContentBounds } from "../app-layout.ts";
import type { ActionToolbarGroup } from "../ui/action-toolbar-layout.ts";
import {
  isCompactAccordionViewport,
  layoutAccordionPopover,
} from "../ui/accordion-layout.ts";
import {
  EDITOR_PANEL_GAP,
  layoutEditorPanelBody,
  layoutEditorPanelHeader,
  measureEditorPanelHeight,
} from "../editor/panel-layout.ts";
import {
  layoutEditorActionToolbars,
  resolveZoomToolbarSize,
} from "../editor/top-chrome-layout.ts";
import { layoutZoomToolbarInBounds } from "../editor/zoom-toolbar-layout.ts";

export type IconEditorAction =
  | "select"
  | "pen"
  | "handles-free"
  | "handles-aligned"
  | "handles-mirrored"
  | "delete"
  | "undo"
  | "redo"
  | "reset"
  | "snap";
export type IconEditorLayoutOptions = {
  availability?: Partial<Record<IconEditorAction, boolean>>;
  previewExpansion?: number;
  appearanceExpansion?: number;
  showAppearance?: boolean;
  camera?: Camera;
};
export type IconEditorPanelLayout = {
  panel: Rect;
  header: Rect;
  body: Rect;
  clip: Rect;
  popover?: Rect;
};

function floatingPanel(
  open: Rect,
  closedHeight: number,
  expansion: number,
  compactBand?: Rect,
  visible = true,
): IconEditorPanelLayout {
  const progress = Number.isFinite(expansion)
    ? Math.max(0, Math.min(1, expansion))
    : 1;
  if (compactBand) {
    const size = Math.min(open.width, closedHeight);
    const panel = {
      x: open.x + open.width - size,
      y: open.y,
      width: size,
      height: visible ? size : 0,
    };
    const popup = layoutAccordionPopover(panel, compactBand, open.height);
    const body = layoutEditorPanelBody(popup);
    const showing = visible && progress > 0;
    return {
      panel,
      header: layoutEditorPanelHeader(panel),
      body,
      clip: showing ? body : { ...body, height: 0 },
      ...(showing ? { popover: popup } : {}),
    };
  }
  const height = visible
    ? closedHeight + (open.height - closedHeight) * progress
    : 0;
  const panel = { ...open, height };
  return {
    panel,
    header: layoutEditorPanelHeader(panel),
    body: layoutEditorPanelBody(open),
    clip: layoutEditorPanelBody(panel),
  };
}

/** Panels and toolbar actions change without moving the fitted artboard under the pointer. */
export function layoutIconEditor(
  width: number,
  height: number,
  viewBox: Rect,
  showHandleModes = false,
  options: IconEditorLayoutOptions = {},
) {
  const viewport = appContentBounds(width, height);
  const available = (action: IconEditorAction) =>
    options.availability === undefined || options.availability[action] === true;
  const modes = (["select", "pen", "snap"] as const).filter(available);
  const handles = showHandleModes
    ? (["handles-free", "handles-aligned", "handles-mirrored"] as const).filter(
        available,
      )
    : [];
  const selection = (["delete"] as const).filter(available);
  const history = (["undo", "redo", "reset"] as const).filter(available);
  const groups: ActionToolbarGroup<IconEditorAction>[] = [];
  for (const actions of [handles, selection, history]) {
    if (actions.length)
      groups.push({ actions, gapBefore: groups.length ? 8 : 0 });
  }
  const {
    toolbarFrame,
    zoomBounds,
    panelViewport,
    navigation,
    actionRowTop,
    toolbar,
  } = layoutEditorActionToolbars<IconEditorAction>(
    width,
    height,
    [{ actions: modes, gapBefore: 0 }],
    groups,
    { showBack: true },
  );
  const {
    x: panelX,
    y: panelY,
    width: panelWidth,
    height: availableHeight,
  } = panelViewport;
  const contentTop = Math.min(
    viewport.height,
    navigation.y + navigation.height + 12,
  );
  const closedHeight = measureEditorPanelHeight(0, false);
  const gap = Math.min(
    EDITOR_PANEL_GAP,
    Math.max(0, availableHeight - 2 * closedHeight),
  );
  const headerHeight = Math.min(closedHeight, availableHeight / 2);
  const previewExtra = measureEditorPanelHeight(80) - closedHeight;
  const appearanceExtra = measureEditorPanelHeight(112) - closedHeight;
  const bodyScale = Math.min(
    1,
    Math.max(0, availableHeight - gap - 2 * headerHeight) /
      (previewExtra + appearanceExtra),
  );
  const previewHeight = headerHeight + previewExtra * bodyScale;
  const appearanceHeight = headerHeight + appearanceExtra * bodyScale;
  const compact = isCompactAccordionViewport(viewport.width);
  const compactBand = compact
    ? { ...panelViewport, x: toolbarFrame.x, width: toolbarFrame.width }
    : undefined;
  const defaultExpansion = Number(!compact);
  const previewPanel = floatingPanel(
    {
      x: panelX,
      y: panelY,
      width: panelWidth,
      height: compact ? measureEditorPanelHeight(80) : previewHeight,
    },
    headerHeight,
    options.previewExpansion ?? defaultExpansion,
    compactBand,
  );
  const appearancePanel = floatingPanel(
    {
      x: panelX,
      y: previewPanel.panel.y + previewPanel.panel.height + gap,
      width: panelWidth,
      height: compact ? measureEditorPanelHeight(112) : appearanceHeight,
    },
    headerHeight,
    options.appearanceExpansion ?? defaultExpansion,
    compactBand,
    options.showAppearance !== false,
  );

  // Keep the artboard centered and clear of the mobile action column as its buttons change.
  const sideInset = compact
    ? Math.min(
        viewport.width / 2,
        toolbarFrame.x +
          Math.max(closedHeight, resolveZoomToolbarSize().height) +
          12,
      )
    : 0;
  const topChromeBottom = Math.max(
    contentTop,
    zoomBounds.y + zoomBounds.height + (zoomBounds.height > 0 ? 12 : 0),
  );
  const header = {
    x: 0,
    y: 0,
    width: viewport.width,
    height: Math.min(actionRowTop, topChromeBottom),
  };
  const fitBounds = {
    x: sideInset,
    y: header.height,
    width: compact ? viewport.width - 2 * sideInset : Math.max(0, panelX - 12),
    height: Math.max(0, actionRowTop - 12 - header.height),
  };
  const body = viewport;
  const padding = compact
    ? 0
    : Math.min(32, fitBounds.width / 2, fitBounds.height / 2);
  const baseScale = Math.max(
    0,
    Math.min(
      20,
      viewBox.width > 0
        ? Math.max(0, fitBounds.width - padding * 2) / viewBox.width
        : 0,
      viewBox.height > 0
        ? Math.max(0, fitBounds.height - padding * 2) / viewBox.height
        : 0,
    ),
  );
  const baseArtboard = {
    x: fitBounds.x + (fitBounds.width - viewBox.width * baseScale) / 2,
    y: fitBounds.y + (fitBounds.height - viewBox.height * baseScale) / 2,
    width: viewBox.width * baseScale,
    height: viewBox.height * baseScale,
  };
  const camera =
    options.camera &&
    [options.camera.x, options.camera.y, options.camera.zoom].every(
      Number.isFinite,
    ) &&
    options.camera.zoom > 0
      ? options.camera
      : DEFAULT_CAMERA;
  const artboard = {
    ...worldToScreen(camera, baseArtboard),
    width: baseArtboard.width * camera.zoom,
    height: baseArtboard.height * camera.zoom,
  };
  const scale = baseScale * camera.zoom;
  const zoomToolbar = layoutZoomToolbarInBounds(zoomBounds, camera.zoom);
  const tile = previewPanel.body;
  const tileScale = Math.min(1, tile.height / 80);
  const inset = Math.min(8, tile.width / 2);
  const iconSize = Math.min(
    32 * tileScale,
    Math.max(0, tile.width - 2 * inset),
  );
  return {
    viewport,
    header,
    body,
    fitBounds,
    navigation,
    artboard,
    scale,
    baseArtboard,
    baseScale,
    toolbar,
    toolbarFrame,
    zoomToolbar,
    previewPanel,
    appearancePanel,
    appearance: appearancePanel.body,
    previewTile: {
      bounds: tile,
      icon: {
        x: tile.x + (tile.width - iconSize) / 2,
        y: tile.y + 8 * tileScale,
        width: iconSize,
        height: iconSize,
      },
      label: {
        x: tile.x + inset,
        y: tile.y + 52 * tileScale,
        width: Math.max(0, tile.width - 2 * inset),
        height: 20 * tileScale,
      },
    },
  };
}

export function iconPointToScreen(
  point: Point,
  viewBox: Rect,
  artboard: Rect,
): Point {
  return {
    x: artboard.x + ((point.x - viewBox.x) * artboard.width) / viewBox.width,
    y: artboard.y + ((point.y - viewBox.y) * artboard.height) / viewBox.height,
  };
}

/** Snapping begins only once a gesture moves; a click preserves fractional geometry. */
export function draggedIconPoint(
  original: Point,
  start: Point,
  current: Point,
  scale: number,
  snap: boolean,
): Point {
  if (!(scale > 0)) return original;
  const point = {
    x: original.x + (current.x - start.x) / scale,
    y: original.y + (current.y - start.y) / scale,
  };
  return snap ? { x: Math.round(point.x), y: Math.round(point.y) } : point;
}
