import { MAX_ZOOM, MIN_ZOOM } from "../core/camera.ts";
import type { Motion } from "../core/motion.ts";
import { createActionToolbar } from "../ui/action-toolbar.ts";
import type { ActionToolbarLayout } from "../ui/action-toolbar-layout.ts";
import { layoutZoomToolbar, type ZoomAction } from "./zoom-toolbar-layout.ts";

export type ZoomActions = {
  zoomIn(): void;
  zoomOut(): void;
  resetZoom(): void;
};
export type ZoomToolbarOptions = {
  semanticPrefix?: string;
  id?: string;
  parent?: HTMLElement;
  viewport?: Pick<HTMLElement, "clientWidth" | "clientHeight">;
  focusTarget?: () => HTMLElement;
  resetLabel?: string;
  layout?: (zoom: number, minZoom: number) => ActionToolbarLayout<ZoomAction>;
};

/** Camera controls use the same glass surface, hit cells, focus and tooltips as editor tools. */
export function createZoomToolbar(
  surface: HTMLElement,
  actions: ZoomActions,
  motion?: Motion,
  options: ZoomToolbarOptions = {},
) {
  const prefix = options.semanticPrefix ?? "editor";
  const semantics = document.createElement("div");
  semantics.id = `${prefix}-zoom-toolbar`;
  semantics.className = "zoom-toolbar";
  semantics.setAttribute("role", "toolbar");
  semantics.setAttribute("aria-label", "Zoom controls");
  const buttons = new Map<ZoomAction, HTMLButtonElement>();
  for (const action of ["zoom-out", "zoom-reset", "zoom-in"] as const) {
    const button = document.createElement("button");
    button.id = `${prefix}-${action}`;
    button.type = "button";
    button.disabled = true;
    semantics.append(button);
    buttons.set(action, button);
  }
  // A host can keep the same controls mounted across screen transitions.
  (
    options.parent ??
    document.querySelector<HTMLElement>("#editor-screen") ??
    surface.parentElement ??
    document.body
  ).append(semantics);
  const viewport = options.viewport ?? surface;
  let zoom = 1;
  let minZoom = MIN_ZOOM;
  let blocked: boolean | undefined;
  const toolbar = createActionToolbar(surface, {
    id: options.id ?? "ui-zoom-toolbar",
    buttons,
    defaultAction: "zoom-reset",
    motion,
    input: "native",
    semanticGroups: [semantics],
    focusTarget: options.focusTarget,
    layout: () =>
      options.layout?.(zoom, minZoom) ??
      layoutZoomToolbar(
        viewport.clientWidth,
        viewport.clientHeight,
        zoom,
        minZoom,
      ),
    activate(action) {
      if (action === "zoom-in") actions.zoomIn();
      else if (action === "zoom-out") actions.zoomOut();
      else actions.resetZoom();
    },
  });

  return {
    element: semantics,
    update(
      nextZoom: number,
      nextBlocked = false,
      nextMinZoom = MIN_ZOOM,
    ): void {
      const value = Number.isFinite(nextZoom)
        ? Math.max(nextMinZoom, Math.min(MAX_ZOOM, nextZoom))
        : 1;
      if (value === zoom && nextMinZoom === minZoom && nextBlocked === blocked)
        return;
      zoom = value;
      minZoom = nextMinZoom;
      blocked = nextBlocked;
      const percent = `${Math.round(zoom * 100)}%`;
      toolbar.update(
        [
          {
            action: "zoom-out",
            icon: "minus",
            label: "Zoom out",
            hidden: zoom <= minZoom,
          },
          {
            action: "zoom-reset",
            text: percent,
            label: `${options.resetLabel ?? "Reset zoom to 100%"} (current: ${percent})`,
          },
          {
            action: "zoom-in",
            icon: "plus",
            label: "Zoom in",
            hidden: zoom >= MAX_ZOOM,
          },
        ],
        blocked,
      );
    },
    get pointerId() {
      return toolbar.pointerId;
    },
    hit: toolbar.hit,
    clearHover: toolbar.clearHover,
    handlePointer: toolbar.handlePointer,
    get overlay() {
      return toolbar.overlay;
    },
    destroy(): void {
      toolbar.destroy();
      semantics.remove();
    },
  };
}
