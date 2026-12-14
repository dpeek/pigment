import type { PremultipliedColor } from "./color.ts";
import type { Point } from "./geometry.ts";
import type { Paint } from "./paint.ts";
import {
  clampCornerRadius,
  distanceToCoverage,
  roundedRectDistance,
} from "./shapes.ts";

export type Stroke = {
  /** Inset width in local CSS pixels. Nonpositive widths draw no stroke. */
  width: number;
  paint: Paint;
};

/**
 * Distance to the inset boundary, using finite inputs and local coordinates.
 * When the inset consumes a dimension, its degenerate distance is still finite;
 * roundedRectCoverages treats that inner region as empty.
 */
export function insetRoundedRectDistance(
  point: Point,
  width: number,
  height: number,
  cornerRadius: number,
  strokeWidth: number,
): number {
  const inset = Math.max(strokeWidth, 0);
  return roundedRectDistance(
    { x: point.x - inset, y: point.y - inset },
    Math.max(width - 2 * inset, 0),
    Math.max(height - 2 * inset, 0),
    Math.max(clampCornerRadius(width, height, cornerRadius) - inset, 0),
  );
}

export type RectCoverages = {
  outer: number;
  inner: number;
  stroke: number;
};

/**
 * Partition the outer coverage into an inner region and an inset border.
 * Pixel widths are distance changes per physical pixel, independently measured
 * at each boundary. Clamping inner to outer keeps the two regions disjoint.
 */
export function roundedRectCoverages(
  width: number,
  height: number,
  strokeWidth: number,
  outerDistance: number,
  innerDistance: number,
  outerPixelWidth: number,
  innerPixelWidth: number,
): RectCoverages {
  if (width <= 0 || height <= 0) return { outer: 0, inner: 0, stroke: 0 };
  const outer = distanceToCoverage(outerDistance, outerPixelWidth);
  const inset = Math.max(strokeWidth, 0);
  if (inset === 0) return { outer, inner: outer, stroke: 0 };
  const inner =
    width <= 2 * inset || height <= 2 * inset
      ? 0
      : Math.min(outer, distanceToCoverage(innerDistance, innerPixelWidth));
  return { outer, inner, stroke: outer - inner };
}

/**
 * Composite the stroke over the fill within its band, then apply coverage once.
 * Inputs are premultiplied; coverages must satisfy 0 <= inner <= outer <= 1.
 * A transparent fill represents an outline without a fill beneath it.
 */
export function compositeStroke(
  fill: PremultipliedColor,
  stroke: PremultipliedColor,
  outerCoverage: number,
  innerCoverage: number,
): PremultipliedColor {
  const band = outerCoverage - innerCoverage;
  const remaining = 1 - stroke.a;
  return {
    r: fill.r * innerCoverage + (stroke.r + fill.r * remaining) * band,
    g: fill.g * innerCoverage + (stroke.g + fill.g * remaining) * band,
    b: fill.b * innerCoverage + (stroke.b + fill.b * remaining) * band,
    a: fill.a * innerCoverage + (stroke.a + fill.a * remaining) * band,
  };
}
