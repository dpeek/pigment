import type { Rect } from "./geometry.ts";
import type { GlyphParagraph, ParagraphLine } from "./glyph-paragraph.ts";
import type { GlyphRun } from "./glyph-run.ts";
import { words } from "./text-segments.ts";

export type CaretStop = { offset: number; x: number };
export type TextCaret = Readonly<{
  offset: number;
  affinity: "upstream" | "downstream";
}>;
export type TextSelection = Readonly<{ anchor: TextCaret; focus: TextCaret }>;
type ParagraphMovement = "left" | "right" | "up" | "down" | "start" | "end";
type SelectionUnit = "word" | "paragraph";

export function hitTextUnit(
  paragraph: GlyphParagraph,
  text: string,
  x: number,
  y: number,
  unit: SelectionUnit,
): TextSelection {
  const line = hitLine(paragraph, y);
  const caret = hitLineCaret(line, x);
  let index = caret.offset;
  if (index > line.start && (index === line.end || x < caretX(line, index)))
    index--;
  let start = index,
    end = index;
  if (unit === "word") {
    const segment = words.segment(text).containing(index);
    if (segment) {
      start = segment.index;
      end = start + segment.segment.length;
    }
  } else {
    // Hard breaks belong to the preceding paragraph, including on blank lines.
    while (start > 0 && !/[\r\n]/.test(text[start - 1])) start--;
    while (end < text.length && !/[\r\n]/.test(text[end])) end++;
    if (text.startsWith("\r\n", end)) end += 2;
    else if (end < text.length) end++;
  }
  return {
    anchor: { offset: start, affinity: "downstream" },
    focus: { offset: end, affinity: "upstream" },
  };
}

/** A shaped cluster can cover several graphemes. Share its advance between their insertion points. */
export function lineCaretStops(
  offsets: readonly number[],
  from: number,
  to: number,
  run: GlyphRun,
): CaretStop[] {
  const stops = offsets.slice(from, to + 1).map((offset) => ({ offset, x: 0 }));
  let anchored = 0;
  function place(end: number, x: number) {
    const left = stops[anchored].x;
    for (let i = anchored + 1; i <= end; i++)
      stops[i].x = left + ((x - left) * (i - anchored)) / (end - anchored);
    anchored = end;
  }
  let index = 0,
    pen = 0;
  for (const glyph of run.glyphs) {
    const offset = stops[0].offset + glyph.cluster;
    while (index + 1 < stops.length && stops[index + 1].offset <= offset)
      index++;
    if (index > anchored) place(index, pen);
    pen += glyph.advance;
  }
  place(stops.length - 1, run.advance);
  return stops;
}

function hitLine(paragraph: GlyphParagraph, y: number) {
  const row = Math.round(
    (y - paragraph.capHeight / 2) / (paragraph.lineHeight || 1),
  );
  return paragraph.lines[
    Math.max(0, Math.min(paragraph.lines.length - 1, row))
  ];
}

export function hitParagraphCaret(
  paragraph: GlyphParagraph,
  x: number,
  y: number,
): TextCaret {
  return hitLineCaret(hitLine(paragraph, y), x);
}

function hitLineCaret({ carets, end }: ParagraphLine, x: number): TextCaret {
  let lo = 0,
    hi = carets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (x < (carets[mid].x + carets[mid + 1].x) / 2) hi = mid;
    else lo = mid + 1;
  }
  const offset = carets[lo].offset;
  return { offset, affinity: offset === end ? "upstream" : "downstream" };
}

function caretRow(lines: ParagraphLine[], caret: TextCaret) {
  const row = lines.findIndex((line) => caret.offset <= line.end);
  if (row < 0) return lines.length - 1;
  return caret.affinity === "downstream" &&
    lines[row + 1]?.start === caret.offset
    ? row + 1
    : row;
}

export function moveParagraphSelection(
  paragraph: GlyphParagraph,
  selection: TextSelection,
  movement: ParagraphMovement,
  extend: boolean,
  preferredX?: number,
): { selection: TextSelection; preferredX?: number } {
  const { lines } = paragraph;
  const { anchor, focus } = selection;
  const row = caretRow(lines, focus);
  const line = lines[row];
  let next = focus;
  let column: number | undefined;
  if (movement === "up" || movement === "down") {
    column = preferredX ?? caretX(line, focus.offset);
    const target = lines[row + (movement === "up" ? -1 : 1)];
    next = target
      ? hitLineCaret(target, column)
      : hitLineCaret(line, movement === "up" ? -Infinity : Infinity);
  } else if (movement === "start" || movement === "end") {
    next = hitLineCaret(line, movement === "start" ? -Infinity : Infinity);
  } else {
    const forward = movement === "right";
    if (!extend && anchor.offset !== focus.offset) {
      next = anchor.offset > focus.offset === forward ? anchor : focus;
    } else {
      const direction = forward ? 1 : -1;
      const index = line.carets.findIndex(
        (stop) => stop.offset === focus.offset,
      );
      let target = line;
      let stop = line.carets[index + direction];
      if (!stop && lines[row + direction]) {
        target = lines[row + direction];
        const edge = forward ? 0 : target.carets.length - 1;
        stop = target.carets[edge];
        if (stop.offset === focus.offset)
          stop = target.carets[edge + direction] ?? stop;
      }
      if (stop)
        next = {
          offset: stop.offset,
          affinity: stop.offset === target.end ? "upstream" : "downstream",
        };
    }
  }
  return {
    selection: { anchor: extend ? anchor : next, focus: next },
    preferredX: column,
  };
}

function caretX(line: ParagraphLine, offset: number) {
  if (offset <= line.start) return 0;
  if (offset >= line.end) return line.advance;
  return line.carets.find((stop) => stop.offset >= offset)!.x;
}

export function paragraphSelectionRects(
  paragraph: GlyphParagraph,
  selection: TextSelection,
): Rect[] {
  const { lines, capHeight, lineHeight } = paragraph;
  const { anchor, focus } = selection;
  const start = Math.min(anchor.offset, focus.offset),
    end = Math.max(anchor.offset, focus.offset);
  const height = Math.max(capHeight, lineHeight);
  const top = (line: ParagraphLine) => line.baseline - (height + capHeight) / 2;
  if (start === end) {
    const line = lines[caretRow(lines, focus)];
    return [{ x: caretX(line, focus.offset), y: top(line), width: 0, height }];
  }
  const rects: Rect[] = [];
  for (const [i, line] of lines.entries()) {
    const nextStart = lines[i + 1]?.start ?? line.end;
    if (end <= line.start || start >= nextStart) continue;
    const left = caretX(line, start);
    const newline = end > line.end && nextStart > line.end;
    const right = caretX(line, end) + (newline ? capHeight / 3 : 0);
    rects.push({ x: left, y: top(line), width: right - left, height });
  }
  return rects;
}
