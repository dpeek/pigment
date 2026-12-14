import { appContentBounds } from "../app-layout.ts";
import {
  DEFAULT_CAMERA,
  MAX_ZOOM,
  MIN_ZOOM,
  type Camera,
} from "../core/camera.ts";
import type { Rect } from "../core/geometry.ts";

const viewportPadding = 24;

/** Fit the opening view to the full canvas, with editor panels floating above it. */
export function initialSceneCamera(
  bounds: Rect,
  width: number,
  height: number,
  options?: { allowZoomOutToFit: boolean },
): Camera {
  if (
    ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) ||
    bounds.width <= 0 ||
    bounds.height <= 0
  )
    return { ...DEFAULT_CAMERA };

  const viewport = appContentBounds(width, height);
  const widthScale = (viewport.width - 2 * viewportPadding) / bounds.width;
  const heightScale = (viewport.height - 2 * viewportPadding) / bounds.height;
  const scale = Math.min(MAX_ZOOM, widthScale, heightScale);
  const zoom =
    options?.allowZoomOutToFit && scale > 0 ? scale : Math.max(MIN_ZOOM, scale);

  return {
    x: (viewport.width - bounds.width * zoom) / 2 - bounds.x * zoom,
    y: (viewport.height - bounds.height * zoom) / 2 - bounds.y * zoom,
    zoom,
  };
}
