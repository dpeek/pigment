/**
 * Normalized RGBA channels (0–1), with straight alpha.
 * RGB uses sRGB encoding. Perceptual gradients convert for interpolation only.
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

function decodeSrgb(x: number): number {
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
}

function encodeSrgb(x: number): number {
  const v = unit(x);
  return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
}

/** Björn Ottosson's D65 matrices (https://bottosson.github.io/posts/oklab/).
 * Store the three premultiplied components once per stop for the fragment shader. */
export function premultipliedOklab(color: Color): [number, number, number] {
  const r = decodeSrgb(color.r),
    g = decodeSrgb(color.g),
    b = decodeSrgb(color.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    color.a * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s),
    color.a * (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s),
    color.a * (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s),
  ];
}

/** Mix in OKLab, clip to the sRGB gamut, then premultiply for compositing. */
export function interpolateOklab(
  from: Color,
  to: Color,
  amount: number,
): PremultipliedColor {
  if (amount <= 0 || sameColor(from, to)) return premultiply(from);
  if (amount >= 1) return premultiply(to);
  // Transparent fades have a constant straight color. Avoid round-trip error.
  if (
    !from.a ||
    !to.a ||
    (from.r === to.r && from.g === to.g && from.b === to.b)
  )
    return interpolateColors(from, to, amount);
  const alpha = from.a * (1 - amount) + to.a * amount;
  const x = premultipliedOklab(from),
    y = premultipliedOklab(to);
  const channel = (i: number) => (x[i] * (1 - amount) + y[i] * amount) / alpha;
  const L = channel(0),
    a = channel(1),
    b = channel(2);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return {
    r:
      alpha *
      encodeSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g:
      alpha *
      encodeSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b:
      alpha *
      encodeSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    a: alpha,
  };
}
