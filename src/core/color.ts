/**
 * Normalized RGBA channels (0–1), with straight alpha.
 * Values currently go directly to the render target; color-space conversion
 * is a separate operation that the renderer does not implement yet.
 */
export type Color = {
  r: number;
  g: number;
  b: number;
  a: number;
};

export function sameColor(x: Color, y: Color): boolean {
  return x.r === y.r && x.g === y.g && x.b === y.b && x.a === y.a;
}

/** Hue in degrees, with saturation and value normalized to 0–1. */
export type Hsv = { h: number; s: number; v: number };

function unit(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

/** Convert straight RGB into HSV; achromatic colors use hue zero. */
export function rgbToHsv(color: Color): Hsv {
  const r = unit(color.r);
  const g = unit(color.g);
  const b = unit(color.b);
  const maximum = Math.max(r, g, b);
  const minimum = Math.min(r, g, b);
  const delta = maximum - minimum;
  let hue = 0;
  if (delta !== 0) {
    const sector =
      maximum === r
        ? (g - b) / delta
        : maximum === g
          ? (b - r) / delta + 2
          : (r - g) / delta + 4;
    hue = (((sector * 60) % 360) + 360) % 360;
  }
  return { h: hue, s: maximum === 0 ? 0 : delta / maximum, v: maximum };
}

/** Convert HSV to straight RGB, wrapping hue and clamping normalized channels. */
export function hsvToRgb(color: Hsv, alpha = 1): Color {
  const hue = Number.isFinite(color.h) ? ((color.h % 360) + 360) % 360 : 0;
  const saturation = unit(color.s);
  const value = unit(color.v);
  const chroma = value * saturation;
  const secondary = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const offset = value - chroma;
  const [r, g, b] =
    hue < 60
      ? [chroma, secondary, 0]
      : hue < 120
        ? [secondary, chroma, 0]
        : hue < 180
          ? [0, chroma, secondary]
          : hue < 240
            ? [0, secondary, chroma]
            : hue < 300
              ? [secondary, 0, chroma]
              : [chroma, 0, secondary];
  return { r: r + offset, g: g + offset, b: b + offset, a: unit(alpha) };
}

/** RGB hex label; alpha is edited separately. */
export function colorToHex(color: Color): string {
  return `#${[color.r, color.g, color.b]
    .map((value) =>
      Math.round(unit(value) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase()}`;
}

/**
 * RGBA whose RGB channels have already been multiplied by alpha.
 * This name documents the representation; it is structurally compatible with
 * Color in TypeScript, so callers must still respect the distinction.
 */
export type PremultipliedColor = {
  r: number;
  g: number;
  b: number;
  a: number;
};

export function premultiply(color: Color): PremultipliedColor {
  return {
    r: color.r * color.a,
    g: color.g * color.a,
    b: color.b * color.a,
    a: color.a,
  };
}

/**
 * Interpolate premultiplied endpoints, clamping finite t to [0, 1].
 * Interpolation uses the current render-target numeric RGB space; no gamma or
 * color-space conversion is performed. The result remains premultiplied.
 */
export function interpolateColors(
  start: Color,
  end: Color,
  t: number,
): PremultipliedColor {
  const amount = Math.max(0, Math.min(1, t));
  const a = premultiply(start);
  const b = premultiply(end);
  return {
    r: a.r + (b.r - a.r) * amount,
    g: a.g + (b.g - a.g) * amount,
    b: a.b + (b.b - a.b) * amount,
    a: a.a + (b.a - a.a) * amount,
  };
}
