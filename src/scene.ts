import type { Affine2D, Rect } from './core/geometry';
import type { Color } from './core/color';
import type { Paint, RectFill, SolidPaint } from './core/paint';
import type { Stroke } from './core/stroke';
import type { IconId } from './icons/index.ts';
import type { FontFamilyId } from './font.ts';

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

/** Geometry is in local CSS pixels; the optional transform maps it into its parent. */
type NodeBounds = Rect & {
  id: string;
  /** Optional display name; IDs remain stable independently of layer labels. */
  name?: string;
  /** Omitted means identity. Transforms act about the local origin. */
  transform?: Affine2D;
};

export type RectNode = NodeBounds & {
  type: 'rect';
  /** Local CSS pixels; defaults to 0 and clamps to half the shorter side. */
  cornerRadius?: number;
  /** Omit for an outline without a fill. */
  fill?: RectFill;
  /** Last inactive paint; switching back restores its settings. */
  fillAlternate?: RectFill;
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

export const TEXT_SIZING_MODES = ['auto-width', 'auto-height', 'fixed'] as const;
export type TextSizing = typeof TEXT_SIZING_MODES[number];

/** Width controls wrapping in auto-height and fixed boxes. Height never clips glyphs. */
export type TextNode = NodeBounds & {
  type: 'text';
  text: string;
  /** Omitted family and weight resolve to Katagami Sans Regular. */
  fontFamily?: FontFamilyId;
  fontWeight?: number;
  fontSize: number;
  /** Baseline spacing in local CSS pixels. Omit for automatic spacing at 120% of the font size. */
  lineHeight?: number;
  /** Older point-text layers default to auto-width. */
  sizing?: TextSizing;
  fill: SolidPaint;
  fillEnabled?: boolean;
};

/** A square view of shared catalogue artwork, tinted independently per instance. */
export type IconNode = NodeBounds & {
  type: 'icon';
  iconId: IconId;
  fill: SolidPaint;
  fillEnabled?: boolean;
};

/**
 * Transparent, fixed bounds around a subtree. Children inherit only the frame's
 * transform: changing its x/y/width/height resizes the bounds without moving or
 * scaling their contents.
 */
export type FrameNode = NodeBounds & {
  type: 'frame';
  /** Clip descendants to the frame outline. Defaults to false. */
  clipContent?: boolean;
  /** Radius of the clip in local CSS pixels. Defaults to 0. */
  cornerRadius?: number;
  /** Painter's order within this frame. */
  children: SceneNode[];
};

export type SceneNode = RectNode | TextNode | IconNode | FrameNode;

export type Scene = {
  /** Drawn as a viewport-sized rectangle before the children. */
  background: Paint;
  /** Last inactive canvas paint, retained when switching paint modes. */
  backgroundAlternate?: Paint;
  /** Painter's order: later children draw over earlier children. */
  children: SceneNode[];
};
