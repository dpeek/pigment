import { interpolateColors, premultiply } from './color.ts';
import type { Color, PremultipliedColor } from './color.ts';
import type { Point } from './geometry.ts';

export type SolidPaint = {
  type: 'solid';
  color: Color;
};

/**
 * Two stops at t=0 and t=1. Endpoints are local CSS pixels measured from the
 * rectangle's top-left, before applying its scene-node transform.
 */
export type LinearGradientPaint = {
  type: 'linear-gradient';
  start: Point;
  end: Point;
  colors: readonly [Color, Color];
};

export type Paint = SolidPaint | LinearGradientPaint;

/** Project onto the gradient axis and clamp; a zero-length axis selects stop 0. */
export function gradientPosition(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return 0;
  const projection = ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared;
  return Math.max(0, Math.min(1, projection));
}

/** Evaluate a paint in local coordinates, returning premultiplied RGBA. */
export function samplePaint(paint: Paint, point: Point): PremultipliedColor {
  switch (paint.type) {
    case 'solid': return premultiply(paint.color);
    case 'linear-gradient':
      return interpolateColors(paint.colors[0], paint.colors[1], gradientPosition(point, paint.start, paint.end));
  }
}
