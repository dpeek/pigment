import type { Color } from './core/color';
import type { Rect } from './core/geometry';
import type { RectNode } from './scene';
import type { IconSource } from './icons/types';

/** A single text run, positioned by its alphabetic baseline in CSS pixels. */
export type TextLabel = {
  text: string;
  font: string;
  x: number;
  y: number;
  color: Color;
  align?: 'left' | 'center';
};

/** A monochrome vector source, tinted from its rasterized alpha coverage. */
export type UiIcon = {
  source: IconSource;
  x: number;
  y: number;
  width: number;
  height: number;
  color: Color;
};

/** One paint layer: rectangles, then icons, then labels, all in CSS pixels. */
export type UiLayer = {
  rectangles: readonly RectNode[];
  labels: readonly TextLabel[];
  icons: readonly UiIcon[];
  clip?: Rect;
};

/** Transient visuals; additional layers paint over the base in array order. */
export type UiOverlay = UiLayer & {
  layers?: readonly UiLayer[];
};

export function uiLayers(overlay: UiOverlay): readonly UiLayer[] {
  return [overlay, ...(overlay.layers ?? [])];
}
