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

/** Backdrop lens for rectangle paints. Alpha controls the entire glass effect. */
export type LiquidGlassPaint = {
  type: 'liquid-glass';
  /** RGB supplies a subtle tint; alpha is the effect opacity. */
  color: Color;
  /** Refraction distance in local CSS pixels; defaults to 12. */
  refraction?: number;
  /** Backdrop blur radius in local CSS pixels; defaults to 1.5. */
  blur?: number;
  /** Bevel width as a fraction of the shorter side; defaults to 0.18 (0.02–0.5). */
  bevelWidth?: number;
  /** Centered lens magnification; defaults to 1 (1–2). */
  magnification?: number;
  /** RGB dispersion along the refraction vector; defaults to 0.035 (0–0.25). */
  dispersion?: number;
  /** White surface reflections and edge glints; defaults to 1 (0–2). */
  specular?: number;
};

export type Paint = SolidPaint | LinearGradientPaint | LiquidGlassPaint;

export type ImageFit = 'cover' | 'contain';
export type ImagePosition = Point;
export const IMAGE_CENTER = { x: 0.5, y: 0.5 } as const;

/** Per-rectangle placement of a registered image. */
export type ImagePaint = {
  type: 'image';
  assetId: string;
  /** Multiplies source alpha, from 0 to 1. Defaults to 1. */
  opacity?: number;
  /** Defaults to cover. Contain leaves any unused space transparent. */
  fit?: ImageFit;
  /** Alignment in local rectangle axes, from top-left (0, 0) to bottom-right (1, 1). Defaults to center. */
  position?: ImagePosition;
};

export type RectFill = Paint | ImagePaint;

/** Project onto the gradient axis and clamp; a zero-length axis selects stop 0. */
export function gradientPosition(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return 0;
  const projection = ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared;
  return Math.max(0, Math.min(1, projection));
}

/** Evaluate a paint locally. Glass falls back to its tint without a rendered backdrop. */
export function samplePaint(paint: Paint, point: Point): PremultipliedColor {
  switch (paint.type) {
    case 'solid':
    case 'liquid-glass': return premultiply(paint.color);
    case 'linear-gradient':
      return interpolateColors(paint.colors[0], paint.colors[1], gradientPosition(point, paint.start, paint.end));
  }
}
