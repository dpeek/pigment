export const DEFAULT_FONT_FAMILY = "Pigment Sans";
const sans = "system-ui, sans-serif";
const serif = "ui-serif, serif";
const mono = "ui-monospace, monospace";

export const fontFamilies = {
  "katagami-sans": {
    label: "Katagami Sans",
    stack: `"${DEFAULT_FONT_FAMILY}", ${sans}`,
  },
  "katagami-serif": {
    label: "Katagami Serif",
    stack: `"Pigment Serif", ${serif}`,
  },
  "katagami-mono": { label: "Katagami Mono", stack: `"Pigment Mono", ${mono}` },
  "system-sans": { label: "System Sans", stack: sans },
  "system-serif": { label: "System Serif", stack: serif },
  "system-mono": { label: "System Mono", stack: mono },
} as const;

export type FontFamilyId = keyof typeof fontFamilies;
export type KatagamiFamilyId = Extract<FontFamilyId, `katagami-${string}`>;
export const fontFamilyOptions = (Object.keys(fontFamilies) as FontFamilyId[])
  .filter((value): value is KatagamiFamilyId => value.startsWith("katagami-"))
  .map((value) => ({ value, label: fontFamilies[value].label }));

export const DEFAULT_TEXT_FAMILY = "katagami-sans" satisfies FontFamilyId;
export const DEFAULT_TEXT_WEIGHT = 400;
const standardWeightRange = { minimum: 100, maximum: 900 } as const;
const katagamiMonoWeightRange = { minimum: 100, maximum: 700 } as const;

export function isFontFamily(family: unknown): family is FontFamilyId {
  return typeof family === "string" && Object.hasOwn(fontFamilies, family);
}

export function resolveFontFamily(family?: unknown): FontFamilyId {
  return isFontFamily(family) ? family : DEFAULT_TEXT_FAMILY;
}

export function fontWeightRange(family: FontFamilyId) {
  return family === "katagami-mono"
    ? katagamiMonoWeightRange
    : standardWeightRange;
}

export function normalizeFontWeight(
  family: FontFamilyId,
  weight = DEFAULT_TEXT_WEIGHT,
): number {
  const { minimum, maximum } = fontWeightRange(family);
  return Number.isFinite(weight)
    ? Math.min(maximum, Math.max(minimum, weight))
    : DEFAULT_TEXT_WEIGHT;
}

/** CSS font shorthand shared by Canvas2D drawing, DOM measurement and native editing. */
export function fontForFamily(
  family: FontFamilyId,
  size: number,
  weight?: number,
): string {
  const font = `${size}px ${fontFamilies[family].stack}`;
  return weight === undefined ? font : `${weight} ${font}`;
}

export function defaultFont(size: number, weight?: number): string {
  return fontForFamily(DEFAULT_TEXT_FAMILY, size, weight);
}
