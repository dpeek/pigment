import type { Affine2D, Rect } from "./geometry.ts";
import { invert } from "./geometry.ts";

export type SlugDirectTransform = {
  /** Normalized source coordinates to logical screen pixels. */
  basis: readonly [number, number, number, number];
  origin: readonly [number, number];
  clipSize: readonly [number, number];
  /** Half a backing pixel projected onto each normalized source axis. */
  dilation: readonly [number, number];
  /** Largest singular value of the source-unit to backing-pixel transform. */
  pixelsPerSourceUnit: number;
};

/** Prepare an affine draw without tying its accuracy or extent to a mask texture. */
export function slugDirectTransform(
  viewBox: Rect,
  bounds: Rect,
  transform: Affine2D,
  scaleX: number,
  scaleY: number,
): SlugDirectTransform | null {
  if (
    ![
      viewBox.width,
      viewBox.height,
      bounds.width,
      bounds.height,
      scaleX,
      scaleY,
    ].every((value) => Number.isFinite(value) && value > 0)
  )
    return null;
  const normalization = Math.max(viewBox.width, viewBox.height);
  const xScale = bounds.width / viewBox.width;
  const yScale = bounds.height / viewBox.height;
  const a = transform.a * xScale;
  const b = transform.b * xScale;
  const c = transform.c * yScale;
  const d = transform.d * yScale;
  const pixelBasis = {
    a: a * scaleX,
    b: b * scaleY,
    c: c * scaleX,
    d: d * scaleY,
    tx: 0,
    ty: 0,
  };
  const inverse = invert(pixelBasis);
  if (!inverse) return null;
  // Normalize first to avoid squaring very large or very small affine entries.
  const magnitude = Math.max(
    Math.abs(pixelBasis.a),
    Math.abs(pixelBasis.b),
    Math.abs(pixelBasis.c),
    Math.abs(pixelBasis.d),
  );
  const na = pixelBasis.a / magnitude,
    nb = pixelBasis.b / magnitude;
  const nc = pixelBasis.c / magnitude,
    nd = pixelBasis.d / magnitude;
  const first = na * na + nb * nb;
  const second = nc * nc + nd * nd;
  const cross = na * nc + nb * nd;
  const pixelsPerSourceUnit =
    magnitude *
    Math.sqrt((first + second + Math.hypot(first - second, 2 * cross)) / 2);
  const result: SlugDirectTransform = {
    basis: [
      a * normalization,
      b * normalization,
      c * normalization,
      d * normalization,
    ],
    origin: [
      transform.a * bounds.x + transform.c * bounds.y + transform.tx,
      transform.b * bounds.x + transform.d * bounds.y + transform.ty,
    ],
    clipSize: [viewBox.width / normalization, viewBox.height / normalization],
    dilation: [
      (Math.abs(inverse.a) + Math.abs(inverse.c)) / (2 * normalization),
      (Math.abs(inverse.b) + Math.abs(inverse.d)) / (2 * normalization),
    ],
    pixelsPerSourceUnit,
  };
  if (
    !Number.isFinite(pixelsPerSourceUnit) ||
    pixelsPerSourceUnit <= 0 ||
    [
      ...result.basis,
      ...result.origin,
      ...result.clipSize,
      ...result.dilation,
    ].some((value) => !Number.isFinite(Math.fround(value))) ||
    [...result.clipSize, ...result.dilation].some(
      (value) => Math.fround(value) <= 0,
    )
  )
    return null;
  return result;
}
