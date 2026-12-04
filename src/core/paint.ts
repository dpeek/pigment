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
  /** Older paints use the classic profile. Each profile retains its own settings. */
  profile?: 'lens';
  lens?: Partial<Record<GlassSetting, number>>;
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

export const GLASS_PROFILES = ['classic', 'lens'] as const;
export type GlassProfile = typeof GLASS_PROFILES[number];
export const GLASS_SETTINGS = ['depth', 'bend', 'dispersion', 'zoom', 'frost', 'rim'] as const;
export type GlassSetting = typeof GLASS_SETTINGS[number];

type GlassControl = { label: string; min: number; max: number; step: number; initial: number; unit?: string };
export const GLASS_CONTROLS: Record<GlassProfile, Record<GlassSetting, GlassControl>> = {
  classic: {
    depth: { label: 'Depth', min: 0.02, max: 0.5, step: 0.01, initial: 0.18 },
    bend: { label: 'Bend', min: 0, max: 48, step: 0.5, initial: 12, unit: ' px' },
    dispersion: { label: 'Dispersion', min: 0, max: 0.25, step: 0.005, initial: 0.035 },
    zoom: { label: 'Zoom', min: 1, max: 2, step: 0.01, initial: 1, unit: '×' },
    frost: { label: 'Frost', min: 0, max: 12, step: 0.1, initial: 1.5, unit: ' px' },
    rim: { label: 'Rim', min: 0, max: 2, step: 0.05, initial: 1 },
  },
  lens: {
    depth: { label: 'Depth', min: 0.05, max: 1, step: 0.01, initial: 0.55 },
    bend: { label: 'Bend', min: -1, max: 3, step: 0.05, initial: 1.7 },
    dispersion: { label: 'Dispersion', min: 0, max: 3, step: 0.05, initial: 1.4 },
    zoom: { label: 'Zoom', min: 1, max: 2, step: 0.01, initial: 1.29, unit: '×' },
    frost: { label: 'Frost', min: 0, max: 12, step: 0.5, initial: 0, unit: ' px' },
    rim: { label: 'Rim', min: 0, max: 1, step: 0.05, initial: 0.8 },
  },
};

const CLASSIC_GLASS_KEYS = {
  depth: 'bevelWidth', bend: 'refraction', dispersion: 'dispersion', zoom: 'magnification', frost: 'blur', rim: 'specular',
} as const;

export type GlassPaintChange = { kind: 'glassProfile'; profile: GlassProfile }
  | { kind: 'glassSetting'; profile: GlassProfile; property: GlassSetting; value: number };

export function isValidGlassPaintChange(change: GlassPaintChange): boolean {
  if (!GLASS_PROFILES.includes(change.profile)) return false;
  if (change.kind === 'glassProfile') return true;
  if (!GLASS_SETTINGS.includes(change.property)) return false;
  const { min, max } = GLASS_CONTROLS[change.profile][change.property];
  return Number.isFinite(change.value) && change.value >= min && change.value <= max;
}

export function glassProfile(paint: LiquidGlassPaint): GlassProfile {
  return paint.profile === 'lens' ? 'lens' : 'classic';
}

export function glassValue(paint: LiquidGlassPaint, property: GlassSetting): number {
  const profile = glassProfile(paint);
  const { min, max, initial } = GLASS_CONTROLS[profile][property];
  const value = profile === 'lens' ? paint.lens?.[property] : paint[CLASSIC_GLASS_KEYS[property]];
  if (value === undefined || !Number.isFinite(value)) return initial;
  // Scene-authored classic paints have always supported larger pixel distances.
  const limit = profile === 'classic' && (property === 'bend' || property === 'frost') ? 1_000_000 : max;
  return Math.max(min, Math.min(limit, value));
}

export function editGlassPaint(paint: LiquidGlassPaint, change: GlassPaintChange): LiquidGlassPaint {
  const profile = glassProfile(paint);
  if (change.kind === 'glassProfile') {
    if (profile === change.profile) return paint;
    const next = { ...paint };
    if (change.profile === 'lens') next.profile = 'lens';
    else delete next.profile;
    return next;
  }
  const { property, value } = change;
  if (profile !== change.profile || value === glassValue(paint, property)) return paint;
  const next = { ...paint };
  const useDefault = value === GLASS_CONTROLS[profile][property].initial;
  if (profile === 'lens') {
    const lens = { ...paint.lens };
    if (useDefault) delete lens[property];
    else lens[property] = value;
    if (Object.keys(lens).length) next.lens = lens;
    else delete next.lens;
  } else if (useDefault) delete next[CLASSIC_GLASS_KEYS[property]];
  else next[CLASSIC_GLASS_KEYS[property]] = value;
  return next;
}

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
