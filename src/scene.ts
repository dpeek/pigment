import type { Affine2D, Rect } from './core/geometry';
import type { Color } from './core/color';
import type { Paint } from './core/paint';
import type { Stroke } from './core/stroke';

/** Offsets and blur are measured in the casting rectangle's local pixels. */
export type DropShadow = {
  offsetX: number;
  offsetY: number;
  blur: number;
  color: Color;
  enabled?: boolean;
};

export const DEFAULT_DROP_SHADOW = {
  offsetX: 0, offsetY: 4, blur: 12, color: { r: 0, g: 0, b: 0, a: 0.32 },
} as const satisfies DropShadow;

/** Geometry is in local CSS pixels; the optional transform maps it into the scene. */
export type RectNode = Rect & {
  type: 'rect';
  id: string;
  /** Omitted means identity. Transforms act about the local origin. */
  transform?: Affine2D;
  /** Local CSS pixels; defaults to 0 and clamps to half the shorter side. */
  cornerRadius?: number;
  /** Omit for an outline without a fill. */
  fill?: Paint;
  /** Last settings for the inactive paint mode; retained across Solid/Linear switches. */
  fillAlternate?: Paint;
  /** False hides the fill while retaining its paint for later re-enabling. */
  fillEnabled?: boolean;
  /** Inset border, painted over the fill. */
  stroke?: Stroke;
  /** Inactive stroke paint mode; independent of fill and the stroke width. */
  strokeAlternate?: Paint;
  /** False hides the stroke while retaining its width and paint. */
  strokeEnabled?: boolean;
  /** A disabled shadow retains its settings. An omitted shadow casts nothing. */
  dropShadow?: DropShadow;
};

export type Scene = {
  /** Drawn as a viewport-sized rectangle before the children. */
  background: Paint;
  /** Painter's order: later children draw over earlier children. */
  children: RectNode[];
};
