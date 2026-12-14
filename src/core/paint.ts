import { interpolateColors, premultiply } from "./color.ts";
import type { Color, PremultipliedColor } from "./color.ts";
import type { Point } from "./geometry.ts";

export type SolidPaint = {
  type: "solid";
  color: Color;
};

/**
 * Two stops at t=0 and t=1. Endpoints are local CSS pixels measured from the
 * rectangle's top-left, before applying its scene-node transform.
 */
export type LinearGradientPaint = {
  type: "linear-gradient";
  start: Point;
  end: Point;
  colors: readonly [Color, Color];
};

/** Backdrop lens for rectangle paints. Alpha controls the entire glass effect. */
export type LiquidGlassPaint = {
  type: "liquid-glass";
  /** RGB supplies a subtle tint; alpha is the effect opacity. */
  color: Color;
  lens?: GlassSettings;
  /** @deprecated Use lens. Legacy scene paints are translated to lens settings. */
  profile?: "lens";
  /** @deprecated Use lens.bend. */
  refraction?: number;
  /** @deprecated Use lens.frost. */
  blur?: number;
  /** @deprecated Use lens.depth. */
  bevelWidth?: number;
  /** @deprecated Use lens.zoom. */
  magnification?: number;
  /** @deprecated Use lens.dispersion. */
  dispersion?: number;
  /** @deprecated Use lens.rim. */
  specular?: number;
};

export const GLASS_SETTINGS = [
  "depth",
  "bend",
  "dispersion",
  "zoom",
  "frost",
  "rim",
] as const;
export type GlassSetting = (typeof GLASS_SETTINGS)[number];
type GlassSettings = Partial<Record<GlassSetting, number>>;

type GlassControl = {
  label: string;
  min: number;
  max: number;
  step: number;
  initial: number;
  unit?: string;
};
export const GLASS_CONTROLS: Record<GlassSetting, GlassControl> = {
  depth: { label: "Depth", min: 0.05, max: 1, step: 0.01, initial: 0.55 },
  bend: { label: "Bend", min: -1, max: 3, step: 0.05, initial: 1.7 },
  dispersion: { label: "Dispersion", min: 0, max: 3, step: 0.05, initial: 1.4 },
  zoom: { label: "Zoom", min: 1, max: 2, step: 0.01, initial: 1.29, unit: "×" },
  frost: {
    label: "Frost",
    min: 0,
    max: 12,
    step: 0.5,
    initial: 0,
    unit: " px",
  },
  rim: { label: "Rim", min: 0, max: 1, step: 0.05, initial: 0.8 },
};

export type GlassPaintChange = {
  kind: "glassSetting";
  property: GlassSetting;
  value: number;
};

export function isValidGlassPaintChange(change: GlassPaintChange): boolean {
  if (!GLASS_SETTINGS.includes(change.property)) return false;
  const { min, max } = GLASS_CONTROLS[change.property];
  return (
    Number.isFinite(change.value) && change.value >= min && change.value <= max
  );
}

/** Map old scene fields into the same optics used by every glass paint. */
export function glassSettings(
  paint: LiquidGlassPaint,
  shortSide: number,
): GlassSettings | undefined {
  if (paint.lens || paint.profile === "lens") return paint.lens;
  const { bevelWidth, refraction, dispersion, magnification, blur, specular } =
    paint;
  if (
    [bevelWidth, refraction, dispersion, magnification, blur, specular].every(
      (value) => value === undefined,
    )
  )
    return;
  const depth = glassValue(
    { depth: Number.isFinite(bevelWidth) ? 2 * bevelWidth! : 0.36 },
    "depth",
  );
  const pixels = Number.isFinite(refraction) ? Math.max(0, refraction!) : 12;
  return {
    depth,
    bend: (4 * pixels) / Math.max(depth * shortSide, 1e-3),
    dispersion: Number.isFinite(dispersion) ? 5 * dispersion! : 0.175,
    zoom: Number.isFinite(magnification) ? magnification : 1,
    frost: Number.isFinite(blur) ? blur : 1.5,
    rim: Number.isFinite(specular) ? 0.5 * specular! : 0.5,
  };
}

export function glassValue(
  settings: GlassSettings | undefined,
  property: GlassSetting,
): number {
  const { min, max, initial } = GLASS_CONTROLS[property];
  const value = settings?.[property];
  if (value === undefined || !Number.isFinite(value)) return initial;
  return Math.max(min, Math.min(max, value));
}

export function editGlassPaint(
  paint: LiquidGlassPaint,
  change: GlassPaintChange,
  shortSide: number,
): LiquidGlassPaint {
  const { property, value } = change;
  const settings = glassSettings(paint, shortSide);
  if (value === glassValue(settings, property)) return paint;
  const lens = { ...settings };
  if (value === GLASS_CONTROLS[property].initial) delete lens[property];
  else lens[property] = value;
  const next: LiquidGlassPaint = { type: "liquid-glass", color: paint.color };
  if (Object.keys(lens).length) next.lens = lens;
  return next;
}

export type Paint = SolidPaint | LinearGradientPaint | LiquidGlassPaint;

export type ImageFit = "cover" | "contain";
export type ImagePosition = Point;
export const IMAGE_CENTER = { x: 0.5, y: 0.5 } as const;

/** Per-rectangle placement of a registered image. */
export type ImagePaint = {
  type: "image";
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
export function gradientPosition(
  point: Point,
  start: Point,
  end: Point,
): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return 0;
  const projection =
    ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared;
  return Math.max(0, Math.min(1, projection));
}

/** Evaluate a paint locally. Glass falls back to its tint without a rendered backdrop. */
export function samplePaint(paint: Paint, point: Point): PremultipliedColor {
  switch (paint.type) {
    case "solid":
    case "liquid-glass":
      return premultiply(paint.color);
    case "linear-gradient":
      return interpolateColors(
        paint.colors[0],
        paint.colors[1],
        gradientPosition(point, paint.start, paint.end),
      );
  }
}
