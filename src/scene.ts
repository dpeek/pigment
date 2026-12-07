import type { Affine2D, Rect } from './core/geometry';
import type { Color } from './core/color';
import type { Paint, RectFill, SolidPaint } from './core/paint';
import type { Stroke } from './core/stroke';
import type { IconId } from './icons/index.ts';
import type { FontFamilyId } from './font.ts';

/** Offsets and blur are measured in the casting shape's local pixels. */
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

type BoxBounds = NodeBounds & {
  /** In a parent stack, use a share of the remaining space along its main axis. */
  layoutFill?: boolean;
};

type BoxAppearance = {
  /** Local CSS pixels; defaults to 0 and clamps to half the shorter side. */
  cornerRadius?: number;
  /** Omit for an outline without a fill. */
  fill?: RectFill;
  /** Last inactive paint; switching back restores its settings. */
  fillAlternate?: RectFill;
  /** False hides the fill while retaining its paint for later re-enabling. */
  fillEnabled?: boolean;
  /** Inset border, painted over the fill and any frame children. */
  stroke?: Stroke;
  /** Inactive stroke paint mode; independent of fill and the stroke width. */
  strokeAlternate?: Paint;
  /** False hides the stroke while retaining its width and paint. */
  strokeEnabled?: boolean;
  /** A disabled shadow retains its settings. An omitted shadow casts nothing. */
  dropShadow?: DropShadow;
};

export type RectNode = BoxBounds & BoxAppearance & { type: 'rect' };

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

export const STACK_DIRECTIONS = ['row', 'column'] as const;
export const FRAME_LAYOUT_MODES = ['free', ...STACK_DIRECTIONS] as const;
export type FrameLayoutMode = typeof FRAME_LAYOUT_MODES[number];
export const STACK_ALIGNMENTS = ['start', 'center', 'end', 'stretch'] as const;
export type FrameLayout = {
  direction: typeof STACK_DIRECTIONS[number];
  align?: typeof STACK_ALIGNMENTS[number];
  gap?: number;
  paddingX?: number;
  paddingY?: number;
};

/** Fixed bounds around a subtree. Children inherit the frame's transform. */
export type FrameNode = BoxBounds & BoxAppearance & {
  type: 'frame';
  /** Arranges children in scene order. Omit for free positioning. */
  layout?: FrameLayout;
  /** Clip descendants to the frame outline. Defaults to false. */
  clipContent?: boolean;
  /** Painter's order within this frame. */
  children: SceneNode[];
};

export type BoxNode = RectNode | FrameNode;
export type SceneNode = BoxNode | TextNode | IconNode;

export function isBoxNode(node: SceneNode | undefined): node is BoxNode {
  return node?.type === 'rect' || node?.type === 'frame';
}

export type Scene = {
  /** Drawn as a viewport-sized rectangle before the children. */
  background: Paint;
  /** Last inactive canvas paint, retained when switching paint modes. */
  backgroundAlternate?: Paint;
  /** Painter's order: later children draw over earlier children. */
  children: SceneNode[];
};
