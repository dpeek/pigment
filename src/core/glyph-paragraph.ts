import { lineCaretStops, type CaretStop } from "./text-selection.ts";
import { graphemes } from "./text-segments.ts";
import type { createGlyphFace, PositionedGlyph } from "./glyph-run.ts";

type GlyphFace = ReturnType<typeof createGlyphFace>;
export type ParagraphLine = {
  carets: CaretStop[];
  start: number;
  end: number;
  baseline: number;
  advance: number;
  glyphStart: number;
  glyphEnd: number;
};
export type GlyphParagraph = {
  lineHeight: number;
  width: number;
  height: number;
  capHeight: number;
  maxAdvance: number;
  missingCount: number;
  lines: ParagraphLine[];
  glyphs: PositionedGlyph[];
};

function hardLine(text: string, start: number) {
  const offsets = [start];
  const words: { from: number; to: number }[] = [];
  let previous = "";
  let followsHyphenatedPrefix = false;
  for (const { segment } of graphemes.segment(text)) {
    const index = offsets.length - 1;
    offsets.push(offsets[index] + segment.length);
    if (segment !== " ") {
      const startsWord =
        !previous ||
        previous === " " ||
        (followsHyphenatedPrefix && /^\p{L}/u.test(segment));
      if (startsWord) words.push({ from: index, to: index + 1 });
      else words[words.length - 1].to = index + 1;
    }
    followsHyphenatedPrefix =
      (segment === "-" || segment === "\u2010") && /^\p{L}/u.test(previous);
    previous = segment;
  }
  return { offsets, words };
}

/** Source offsets are UTF-16. A hard break belongs to the gap between adjacent line ranges. */
export function prepareGlyphParagraph(
  face: GlyphFace,
  text: string,
  size: number,
) {
  const paragraphs: ReturnType<typeof hardLine>[] = [];
  let start = 0;
  for (const part of text.split(/(\r\n|[\r\n])/)) {
    if (!/^[\r\n]/.test(part)) paragraphs.push(hardLine(part, start));
    start += part.length;
  }
  const widths = new Map<string, number>();
  function widthOf(from: number, to: number) {
    const slice = text.slice(from, to);
    const cached = widths.get(slice);
    if (cached !== undefined) return cached;
    const width = face.measure(slice, size);
    if (widths.size >= 512) widths.clear();
    widths.set(slice, width);
    return width;
  }

  function layout(width: number, lineHeight: number): GlyphParagraph {
    const glyphs: PositionedGlyph[] = [];
    const lines: ParagraphLine[] = [];
    let maxAdvance = 0;
    let capHeight = 0;
    let missingCount = 0;
    function append(offsets: number[], from: number, to: number) {
      const start = offsets[from],
        end = offsets[to];
      const run = face.layout(text.slice(start, end), size);
      const carets = lineCaretStops(offsets, from, to, run);
      capHeight = run.capHeight;
      const y = lines.length * lineHeight;
      const glyphStart = glyphs.length;
      for (const glyph of run.glyphs) {
        if (glyph.missing) missingCount++;
        glyph.cluster += start;
        if (glyph.ink) glyph.ink.y += y;
        if (glyph.drawing) glyph.drawing.y += y;
        glyphs.push(glyph);
      }
      lines.push({
        start,
        end,
        carets,
        baseline: y + capHeight,
        advance: run.advance,
        glyphStart,
        glyphEnd: glyphs.length,
      });
      maxAdvance = Math.max(maxAdvance, run.advance);
    }

    for (const { offsets, words } of paragraphs) {
      if (width === Infinity) {
        append(offsets, 0, offsets.length - 1);
        continue;
      }
      let lineStart = 0;
      for (const word of words) {
        if (widthOf(offsets[lineStart], offsets[word.to]) <= width) continue;
        if (lineStart < word.from) {
          append(offsets, lineStart, word.from);
          lineStart = word.from;
          if (widthOf(offsets[lineStart], offsets[word.to]) <= width) continue;
        }
        while (lineStart < word.to) {
          // Probe outward from this break so a long unbroken word costs only the prefixes of each line.
          const fits = (end: number) =>
            widthOf(offsets[lineStart], offsets[end]) <= width;
          let fit = lineStart + 1;
          let probe = Math.min(word.to, fit + 1);
          while (fit < probe && fits(probe)) {
            fit = probe;
            probe = Math.min(word.to, lineStart + 2 * (fit - lineStart));
          }
          if (fit === word.to) break;
          while (probe - fit > 1) {
            const mid = Math.floor((probe + fit) / 2);
            if (fits(mid)) fit = mid;
            else probe = mid;
          }
          append(offsets, lineStart, fit);
          lineStart = fit;
        }
      }
      append(offsets, lineStart, offsets.length - 1);
    }
    return {
      width,
      lineHeight,
      height: capHeight + (lines.length - 1) * lineHeight,
      maxAdvance,
      capHeight,
      missingCount,
      lines,
      glyphs,
    };
  }
  return { layout };
}
