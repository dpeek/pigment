import type { Affine2D, Point } from "./geometry.ts";

/** Screen position = document position × zoom + the camera's screen-pixel offset. */
export type Camera = { x: number; y: number; zoom: number };

export const DEFAULT_CAMERA: Readonly<Camera> = Object.freeze({
  x: 0,
  y: 0,
  zoom: 1,
});
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;

function finitePoint(point: Point): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

function usableCamera(camera: Camera): Camera {
  return finitePoint(camera) && Number.isFinite(camera.zoom) && camera.zoom > 0
    ? camera
    : DEFAULT_CAMERA;
}

/** Invalid coordinates have no usable screen position; keep them out of GPU data. */
function usablePoint(point: Point): Point {
  return finitePoint(point) ? point : { x: 0, y: 0 };
}

export function cameraTransform(camera: Camera): Affine2D {
  const { x, y, zoom } = usableCamera(camera);
  return { a: zoom, b: 0, c: 0, d: zoom, tx: x, ty: y };
}

export function worldToScreen(camera: Camera, point: Point): Point {
  const { x, y, zoom } = usableCamera(camera);
  return usablePoint({ x: point.x * zoom + x, y: point.y * zoom + y });
}

export function screenToWorld(camera: Camera, point: Point): Point {
  const { x, y, zoom } = usableCamera(camera);
  return usablePoint({ x: (point.x - x) / zoom, y: (point.y - y) / zoom });
}

/** Pan by screen pixels, independent of the current document magnification. */
export function panCamera(camera: Camera, deltaScreen: Point): Camera {
  const current = usableCamera(camera);
  const next = {
    ...current,
    x: current.x + deltaScreen.x,
    y: current.y + deltaScreen.y,
  };
  return finitePoint(next) ? next : current;
}

/** Clamp the requested zoom while keeping the document point under the pointer fixed. */
export function zoomCameraAt(
  camera: Camera,
  anchorScreen: Point,
  nextZoom: number,
  minZoom = MIN_ZOOM,
): Camera {
  const current = usableCamera(camera);
  if (!finitePoint(anchorScreen) || !Number.isFinite(nextZoom)) return current;
  const floor =
    minZoom > 0 && Number.isFinite(minZoom)
      ? Math.min(minZoom, MAX_ZOOM)
      : MIN_ZOOM;
  const zoom = Math.max(floor, Math.min(MAX_ZOOM, nextZoom));
  if (zoom === current.zoom) return current;
  const ratio = zoom / current.zoom;
  const next = {
    x: anchorScreen.x - (anchorScreen.x - current.x) * ratio,
    y: anchorScreen.y - (anchorScreen.y - current.y) * ratio,
    zoom,
  };
  return finitePoint(next) ? next : current;
}
