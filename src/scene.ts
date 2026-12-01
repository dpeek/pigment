import type { Affine2D, Rect } from './core/geometry';
import type { Paint } from './core/paint';
import type { Stroke } from './core/stroke';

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
};

export type Scene = {
  /** Drawn as a viewport-sized rectangle before the children. */
  background: Paint;
  /** Painter's order: later children draw over earlier children. */
  children: RectNode[];
};
