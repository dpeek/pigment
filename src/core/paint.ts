import { interpolateColors, interpolateOklab, premultiply } from "./color.ts";
import type { Color, PremultipliedColor } from "./color.ts";
import { invert } from "./geometry.ts";
import type { Point } from "./geometry.ts";

export type SolidPaint = {
  type: "solid";
  color: Color;
};

export type GradientInterpolation = "srgb" | "oklab";
export type GradientChange =
  | { kind: "gradientInterpolation"; interpolation: GradientInterpolation }
  | { kind: "gradientAxis"; start: Point; end: Point; secondary?: Point }
  | { kind: "gradientStops"; stops: readonly GradientStop[] };

export type GradientStop = { offset: number; color: Color };

/** Endpoints are local CSS pixels, before the node transform. Older paints
 * store only the colors at 0 and 1. Preserve that form until stops change. */
export type LinearGradientPaint = {
  type: "linear-gradient";
  interpolation?: GradientInterpolation;
  start: Point;
  end: Point;
} & (
  | { colors: readonly [Color, Color]; stops?: never }
  | { stops: readonly GradientStop[]; colors?: never }
);

export type CenteredGradientPaint = {
  interpolation?: GradientInterpolation;
  type: "radial-gradient" | "angular-gradient" | "diamond-gradient";
  /** Center, zero-angle radius and optional second radius in local pixels. */
  start: Point;
  end: Point;
  secondary?: Point;
  stops: readonly GradientStop[];
  colors?: never;
};
export type GradientPaint = LinearGradientPaint | CenteredGradientPaint;
export const GRADIENT_NAMES = {
  "linear-gradient": "Linear",
  "radial-gradient": "Radial",
  "angular-gradient": "Angular",
  "diamond-gradient": "Diamond",
} as const;

export function isGradientType(type: string): type is GradientPaint["type"] {
  return typeof type === "string" && Object.hasOwn(GRADIENT_NAMES, type);
}
export function isGradient(
  paint: RectFill | undefined,
): paint is GradientPaint {
  return !!paint && isGradientType(paint.type);
}

/** The implicit secondary radius is a clockwise quarter turn of the primary. */
export function secondaryPoint(paint: CenteredGradientPaint): Point {
  const { start, end } = paint;
  return (
    paint.secondary ?? {
      x: start.x - (end.y - start.y),
      y: start.y + (end.x - start.x),
    }
  );
}

/** Invert once per GPU instance. Keep the translation separate so the center
 * stays exact and tiny gradients far from the local origin retain precision. */
export function gradientBasis(paint: CenteredGradientPaint) {
  const { start, end } = paint;
  const side = secondaryPoint(paint);
  return invert({
    a: end.x - start.x,
    b: end.y - start.y,
    c: side.x - start.x,
    d: side.y - start.y,
    tx: 0,
    ty: 0,
  });
}

export function angularPosition(x: number, y: number): number {
  if (y === 0) return x < 0 ? 0.5 : 0;
  const turns = Math.atan2(y, x) / (Math.PI * 2);
  return turns < 0 ? 1 + turns : turns;
}

export function gradientStops(paint: GradientPaint): readonly GradientStop[] {
  return (
    paint.stops ?? [
      { offset: 0, color: paint.colors[0] },
      { offset: 1, color: paint.colors[1] },
    ]
  );
}

/** Equal offsets make a hard edge. The last stop at the edge wins. */
export function sampleStops(
  stops: readonly GradientStop[],
  t: number,
  interpolation: GradientInterpolation = "srgb",
): PremultipliedColor {
  const right = stops.findIndex((stop) => stop.offset > t);
  if (right <= 0)
    return premultiply(stops[right === 0 ? 0 : stops.length - 1].color);
  const a = stops[right - 1],
    b = stops[right];
  const mix = interpolation === "oklab" ? interpolateOklab : interpolateColors;
  return mix(a.color, b.color, (t - a.offset) / (b.offset - a.offset));
}

/** Insertion uses the existing ramp so the new stop doesn't alter its appearance. */
export function sampledStop(
  stops: readonly GradientStop[],
  offset: number,
  interpolation?: GradientInterpolation,
): GradientStop {
  const { r, g, b, a } = sampleStops(stops, offset, interpolation);
  const channel = (value: number) =>
    a === 0 ? 0 : Math.min(1, Math.max(0, value / a));
  return { offset, color: { r: channel(r), g: channel(g), b: channel(b), a } };
}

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

export type Paint = SolidPaint | GradientPaint | LiquidGlassPaint;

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
    case "radial-gradient":
    case "angular-gradient":
    case "diamond-gradient": {
      const basis = gradientBasis(paint);
      if (!basis) return premultiply(paint.stops[0].color);
      const dx = point.x - paint.start.x,
        dy = point.y - paint.start.y;
      const u = basis.a * dx + basis.c * dy,
        v = basis.b * dx + basis.d * dy;
      const t =
        paint.type === "angular-gradient"
          ? angularPosition(u, v)
          : paint.type === "diamond-gradient"
            ? Math.abs(u) + Math.abs(v)
            : Math.hypot(u, v);
      return sampleStops(paint.stops, Math.min(1, t), paint.interpolation);
    }
    case "linear-gradient":
      const t = gradientPosition(point, paint.start, paint.end);
      if (paint.colors && paint.interpolation !== "oklab")
        return interpolateColors(paint.colors[0], paint.colors[1], t);
      const stops = gradientStops(paint);
      if (paint.start.x === paint.end.x && paint.start.y === paint.end.y)
        return premultiply(stops[0].color);
      return sampleStops(stops, t, paint.interpolation);
  }
}
