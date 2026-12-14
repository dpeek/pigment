import type { Color } from "./core/color.ts";
import { invalidateAppearance } from "./app-invalidation.ts";

/** Semantic component colors. Document paints copy swatches rather than linking. */
const defaults = {
  "canvas-background": { r: 22 / 255, g: 22 / 255, b: 22 / 255, a: 1 },
  surface: { r: 36 / 255, g: 36 / 255, b: 36 / 255, a: 1 },
  "field-background": { r: 29 / 255, g: 29 / 255, b: 29 / 255, a: 1 },
  hover: { r: 53 / 255, g: 53 / 255, b: 53 / 255, a: 1 },
  pressed: { r: 64 / 255, g: 64 / 255, b: 64 / 255, a: 1 },
  accent: { r: 22 / 255, g: 135 / 255, b: 1, a: 1 },
  text: { r: 1, g: 1, b: 1, a: 1 },
  "text-muted": { r: 1, g: 1, b: 1, a: 0.65 },
  border: { r: 1, g: 1, b: 1, a: 0.2 },
} satisfies Record<string, Color>;

export type ColorTokenId = keyof typeof defaults;
export const colorTokenIds = Object.keys(defaults) as readonly ColorTokenId[];
const colors = Object.fromEntries(
  colorTokenIds.map((id) => [id, { ...defaults[id] }]),
) as Record<ColorTokenId, Color>;
let revision = 0;

/** Stable live references let long-lived UI drawing objects follow theme edits. */
export function themeColor(id: ColorTokenId): Color {
  return colors[id];
}
export function defaultThemeColor(id: ColorTokenId): Color {
  return { ...defaults[id] };
}
export function themeRevision(): number {
  return revision;
}
export function isColorTokenId(id: string): id is ColorTokenId {
  return Object.hasOwn(defaults, id);
}

export function updateThemeColor(id: ColorTokenId, color: Color): void {
  if (
    !isColorTokenId(id) ||
    ![color.r, color.g, color.b, color.a].every(
      (channel) => Number.isFinite(channel) && channel >= 0 && channel <= 1,
    )
  )
    throw new RangeError("Invalid theme color.");
  const current = colors[id];
  if (
    current.r === color.r &&
    current.g === color.g &&
    current.b === color.b &&
    current.a === color.a
  )
    return;
  Object.assign(current, color);
  revision++;
  invalidateAppearance();
}

export type ThemeSnapshot = Record<ColorTokenId, Color>;
export function snapshotTheme(): ThemeSnapshot {
  return Object.fromEntries(
    colorTokenIds.map((id) => [id, { ...colors[id] }]),
  ) as ThemeSnapshot;
}
export function restoreTheme(snapshot: ThemeSnapshot): void {
  for (const id of colorTokenIds) updateThemeColor(id, snapshot[id]);
}
export function resetTheme(): void {
  for (const id of colorTokenIds) updateThemeColor(id, defaults[id]);
}
