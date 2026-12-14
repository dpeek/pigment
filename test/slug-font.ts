import { Font } from "text-shaper";
import { createGlyphFace } from "../src/core/glyph-run";
import type { VectorGraphic } from "../src/core/path";

export type SpecimenGlyph = {
  graphic: VectorGraphic;
  x: number;
  y: number;
  width: number;
  height: number;
};
export type FontSpecimen = {
  text: string;
  glyphs: SpecimenGlyph[];
  advance: number;
  uniqueGlyphs: number;
  unitsPerEm: number;
};

/** Font outlines and shaping only: no Canvas2D, CSS font measurement or DOM wrapping. */
export async function loadFontSpecimen(
  text = "office · A\u0308 e\u0301 · Pigment",
): Promise<FontSpecimen> {
  const response = await fetch(
    `${import.meta.env.BASE_URL}fonts/Inter-variable.ttf`,
  );
  if (!response.ok)
    throw new Error(`Unable to load bundled Inter font (${response.status})`);
  const font = Font.load(await response.arrayBuffer());
  const run = createGlyphFace(font).layout(text, font.unitsPerEm);
  const glyphs = run.glyphs.flatMap(({ drawing }) =>
    drawing ? [{ ...drawing, y: drawing.y - run.capHeight }] : [],
  );
  const uniqueGlyphs = new Set(glyphs.map((glyph) => glyph.graphic)).size;
  return {
    text,
    glyphs,
    advance: run.advance,
    uniqueGlyphs,
    unitsPerEm: font.unitsPerEm,
  };
}
