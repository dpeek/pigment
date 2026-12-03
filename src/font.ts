export const DEFAULT_FONT_FAMILY = 'Pigment Sans';
const sans = 'system-ui, sans-serif';
const serif = 'ui-serif, serif';
const mono = 'ui-monospace, monospace';

export const fontFamilies = {
  'katagami-sans': { label: 'Katagami Sans', stack: `"${DEFAULT_FONT_FAMILY}", ${sans}` },
  'katagami-serif': { label: 'Katagami Serif', stack: `"Pigment Serif", ${serif}` },
  'katagami-mono': { label: 'Katagami Mono', stack: `"Pigment Mono", ${mono}` },
  'system-sans': { label: 'System Sans', stack: sans },
  'system-serif': { label: 'System Serif', stack: serif },
  'system-mono': { label: 'System Mono', stack: mono },
} as const;

export type FontFamilyId = keyof typeof fontFamilies;
export type MonoFamilyId = Extract<FontFamilyId, `${string}-mono`>;

/** CSS font shorthand shared by Canvas2D drawing, DOM measurement and native editing. */
export function fontForFamily(family: FontFamilyId, size: number, weight?: number): string {
  const font = `${size}px ${fontFamilies[family].stack}`;
  return weight === undefined ? font : `${weight} ${font}`;
}

export function defaultFont(size: number, weight?: number): string {
  return fontForFamily('katagami-sans', size, weight);
}
