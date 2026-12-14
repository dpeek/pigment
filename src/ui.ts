import type { Color } from "./core/color";
import type { GlyphRun } from "./core/glyph-run";
import {
  intersectRects,
  rectFitsClip,
  type Affine2D,
  type Rect,
} from "./core/geometry.ts";
import { DEFAULT_DROP_SHADOW } from "./scene.ts";
import { themeColor } from "./theme.ts";
import type { DropShadow, FrameNode, RectNode } from "./scene";
import type { IconSource } from "./icons/types";
import type { TooltipTarget } from "./ui/tooltip";

/** A single text run. Its y coordinate centers the font's cap-to-alphabetic box in CSS pixels. */
export type TextLabel = {
  text: string;
  font: string;
  x: number;
  y: number;
  color: Color;
  align?: "left" | "center";
  glyphRun?: GlyphRun;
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

const controlGlow = { offsetX: 0, offsetY: 0, blur: 6 } as const;

/** Drop shadow dimensions are in screen-space CSS pixels. */
export const UI_SHADOWS = {
  focus: {
    ...controlGlow,
    get color(): Color {
      const accent = themeColor("accent");
      return { ...accent, a: accent.a * 0.55 };
    },
  },
  invalid: { ...controlGlow, color: { r: 1, g: 0.35, b: 0.35, a: 0.55 } },
  panel: DEFAULT_DROP_SHADOW,
  glass: {
    offsetX: 0,
    offsetY: 2,
    blur: 10,
    color: { r: 0, g: 0, b: 0, a: 0.12 },
  },
  tooltip: {
    offsetX: 0,
    offsetY: 2,
    blur: 6,
    color: { r: 0, g: 0, b: 0, a: 0.26 },
  },
} as const satisfies Record<string, DropShadow>;

/** Floating surfaces cast from their axis-aligned screen bounds. */
export type UiRect = RectNode & {
  /** Opaque gray cells behind the fill, inside the rectangle's rounded edge. */
  checkerboard?: { cellSize: number; light: number; dark: number };
  /** This chrome surface hides foreground marks even when its paint is translucent. */
  occludesForeground?: boolean;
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
  /** Rounded document clips in world coordinates, ordered outermost first. */
  clipFrames?: readonly FrameNode[];
  tooltipTargets?: readonly TooltipTarget[];
};

/** Transient visuals; additional layers paint over the base in array order. */
export type UiOverlay = UiLayer & {
  layers?: readonly UiLayer[];
  /** Marks composited outside chrome footprints after glass backdrops are sampled. */
  foreground?: readonly UiLayer[];
};

export function uiLayers(overlay: UiOverlay): readonly UiLayer[] {
  return [overlay, ...(overlay.layers ?? [])];
}

/** Intersect each drawing layer with a parent's reveal bounds, including its tooltip hit areas. */
export function clipUiLayers(
  layers: readonly UiLayer[],
  bounds: Rect,
  showTooltips = true,
): UiLayer[] {
  const result: UiLayer[] = [];
  if (bounds.width <= 0 || bounds.height <= 0) return result;
  for (const layer of layers) {
    const clip = layer.clip ? intersectRects(layer.clip, bounds) : bounds;
    if (clip)
      result.push({
        ...layer,
        clip,
        tooltipTargets: showTooltips
          ? layer.tooltipTargets?.filter((target) =>
              rectFitsClip(target.anchor, bounds),
            )
          : undefined,
      });
  }
  return result;
}
