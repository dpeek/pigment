import type { Rect } from "../core/geometry";

/** Convert a CSS clip to a framebuffer scissor, or null when nothing is visible. */
export function clipToScissor(
  clip: Rect | undefined,
  width: number,
  height: number,
  pixelWidth: number,
  pixelHeight: number,
): Rect | null {
  if (
    ![width, height, pixelWidth, pixelHeight].every(Number.isFinite) ||
    width <= 0 ||
    height <= 0 ||
    pixelWidth <= 0 ||
    pixelHeight <= 0 ||
    !Number.isInteger(pixelWidth) ||
    !Number.isInteger(pixelHeight)
  )
    return null;
  if (!clip) return { x: 0, y: 0, width: pixelWidth, height: pixelHeight };
  if (
    ![clip.x, clip.y, clip.width, clip.height].every(Number.isFinite) ||
    clip.width <= 0 ||
    clip.height <= 0
  )
    return null;

  const left = Math.max(0, Math.min(width, clip.x));
  const top = Math.max(0, Math.min(height, clip.y));
  const right = Math.max(0, Math.min(width, clip.x + clip.width));
  const bottom = Math.max(0, Math.min(height, clip.y + clip.height));
  if (right <= left || bottom <= top) return null;

  // Scissors have integer edges. Keep pixels whose centers lie in the half-open
  // clip, using the actual backing scale (which may differ from nominal DPR).
  const x = Math.max(0, Math.ceil((left * pixelWidth) / width - 0.5));
  const y = Math.max(0, Math.ceil((top * pixelHeight) / height - 0.5));
  const endX = Math.ceil((right * pixelWidth) / width - 0.5);
  const endY = Math.ceil((bottom * pixelHeight) / height - 0.5);
  if (endX <= x || endY <= y) return null;
  return { x, y, width: endX - x, height: endY - y };
}
