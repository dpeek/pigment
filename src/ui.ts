import type { Color } from './core/color';
import type { Affine2D, Rect } from './core/geometry';
import { DEFAULT_DROP_SHADOW } from './scene.ts';
import type { DropShadow, RectNode } from './scene';
import type { IconSource } from './icons/types';
import type { TooltipTarget } from './ui/tooltip';

/** A single text run. Its y coordinate centers the font's cap-to-alphabetic box in CSS pixels. */
export type TextLabel = {
  text: string;
  font: string;
  x: number;
  y: number;
  color: Color;
  align?: 'left' | 'center';
  /** Maps document runs to screen space. UI labels already use screen coordinates. */
  transform?: Affine2D;
};

/** A monochrome vector source, tinted once from its combined path coverage. */
export type UiIcon = {
  source: IconSource;
  x: number;
  y: number;
  width: number;
  height: number;
  color: Color;
  transform?: Affine2D;
};

/** Drop shadow dimensions are in screen-space CSS pixels. */
export const UI_SHADOWS = {
  panel: DEFAULT_DROP_SHADOW,
  tooltip: { offsetX: 0, offsetY: 2, blur: 6, color: { r: 0, g: 0, b: 0, a: 0.26 } },
} as const satisfies Record<string, DropShadow>;

/** Floating surfaces cast from their axis-aligned screen bounds. */
export type UiRect = RectNode & {
  /** Opaque gray cells behind the fill, inside the rectangle's rounded edge. */
  checkerboard?: { cellSize: number; light: number; dark: number };
} & (
  | { shadow?: undefined }
  | { transform?: undefined; shadow?: keyof typeof UI_SHADOWS }
);

/** One paint layer: rectangles, then icons, then labels, all in CSS pixels. */
export type UiLayer = {
  rectangles: readonly UiRect[];
  labels: readonly TextLabel[];
  icons: readonly UiIcon[];
  clip?: Rect;
  tooltipTargets?: readonly TooltipTarget[];
};

/** Transient visuals; additional layers paint over the base in array order. */
export type UiOverlay = UiLayer & {
  layers?: readonly UiLayer[];
};

export function uiLayers(overlay: UiOverlay): readonly UiLayer[] {
  return [overlay, ...(overlay.layers ?? [])];
}
