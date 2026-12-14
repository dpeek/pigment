import { MAX_ZOOM, MIN_ZOOM } from "../core/camera.ts";
import type { Rect } from "../core/geometry.ts";
import {
  layoutActionToolbarAtCorner,
  type ActionToolbarLayout,
} from "../ui/action-toolbar-layout.ts";
import {
  layoutEditorTopChrome,
  resolveZoomToolbarSize,
} from "./top-chrome-layout.ts";

export type ZoomAction = "zoom-out" | "zoom-reset" | "zoom-in";

/** Camera limits hide unavailable actions without moving the inspector stack. */
export function layoutZoomToolbar(
  width: number,
  height: number,
  zoom = 1,
  minZoom = MIN_ZOOM,
): ActionToolbarLayout<ZoomAction> {
  return layoutZoomToolbarInBounds(
    layoutEditorTopChrome(width, height).zoomBounds,
    zoom,
    minZoom,
  );
}

/** Reuse the camera controls in a host's reserved, already-inset top-right bounds. */
export function layoutZoomToolbarInBounds(
  bounds: Rect,
  zoom = 1,
  minZoom = MIN_ZOOM,
): ActionToolbarLayout<ZoomAction> {
  const value = Number.isFinite(zoom) ? zoom : 1;
  const actions: ZoomAction[] = [
    ...(value > minZoom ? ["zoom-out" as const] : []),
    "zoom-reset",
    ...(value < MAX_ZOOM ? ["zoom-in" as const] : []),
  ];
  return layoutActionToolbarAtCorner(
    bounds,
    [{ actions, gapBefore: 0 }],
    "top-right",
    { "zoom-reset": resolveZoomToolbarSize().resetWidth },
  );
}
