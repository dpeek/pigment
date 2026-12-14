import type { Point } from "./geometry.ts";

/**
 * Shape calculations expect finite inputs and nonnegative dimensions. They use
 * JavaScript's double precision; the corresponding GPU functions use f32.
 */
export function clampCornerRadius(
  width: number,
  height: number,
  radius: number,
): number {
  return Math.min(
    Math.max(radius, 0),
    Math.max(Math.min(width, height) / 2, 0),
  );
}

/**
 * Signed distance in local units: negative inside, zero on the boundary.
 * The rectangle's top-left is (0, 0); all four corners share one radius.
 * A zero dimension describes a line or point; coverage treats it as empty.
 */
export function roundedRectDistance(
  point: Point,
  width: number,
  height: number,
  cornerRadius = 0,
): number {
  const radius = clampCornerRadius(width, height, cornerRadius);
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const qx = Math.abs(point.x - halfWidth) - (halfWidth - radius);
  const qy = Math.abs(point.y - halfHeight) - (halfHeight - radius);
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    radius
  );
}

/** Linear edge coverage; pixelWidth is the distance change across one pixel. */
export function distanceToCoverage(
  distance: number,
  pixelWidth: number,
): number {
  return Math.min(Math.max(0.5 - distance / Math.max(pixelWidth, 1e-6), 0), 1);
}

export function roundedRectCoverage(
  point: Point,
  width: number,
  height: number,
  cornerRadius: number,
  pixelWidth: number,
): number {
  if (width <= 0 || height <= 0) return 0;
  return distanceToCoverage(
    roundedRectDistance(point, width, height, cornerRadius),
    pixelWidth,
  );
}
