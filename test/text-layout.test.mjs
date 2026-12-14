import assert from "node:assert/strict";
import test from "node:test";
import {
  layoutText,
  refreshTextBounds,
  sizeTextNode,
} from "../src/text-layout.ts";
import { clearFontMetrics } from "../src/text-metrics.ts";

test("scene text layout resolves family and weight for each node and refreshes only automatic dimensions", () => {
  const originalCanvas = globalThis.OffscreenCanvas;
  let loaded = false;
  globalThis.OffscreenCanvas = class {
    getContext() {
      return {
        measureText(text) {
          const cap = loaded ? 16 : 12;
          const weight = Number.parseFloat(this.font);
          const advance =
            (this.font.includes("Pigment Mono") ? 10 : 8) +
            weight / 1000 +
            Number(loaded);
          const width = text.length * advance;
          return {
            width,
            actualBoundingBoxAscent: cap,
            actualBoundingBoxDescent: 0,
            actualBoundingBoxLeft: 0,
            actualBoundingBoxRight: width,
            fontBoundingBoxAscent: cap,
            fontBoundingBoxDescent: 4,
          };
        },
      };
    }
  };
  try {
    const node = {
      type: "text",
      id: "sample",
      x: 0,
      y: 0,
      text: "Pigment",
      fontSize: 20,
    };
    const legacy = layoutText(node);
    assert.equal(legacy.font, '400 20px "Pigment Sans", system-ui, sans-serif');
    assert.equal(
      layoutText({ ...node, fontFamily: "katagami-sans", fontWeight: 400 }),
      legacy,
    );
    node.fontWeight = 425.5;
    const medium = layoutText(node);
    assert.match(medium.font, /^425\.5 /);
    assert.ok(medium.width > legacy.width);
    node.fontFamily = "katagami-mono";
    assert.ok(layoutText(node).width > medium.width);
    node.fontWeight = 900;
    assert.equal(
      layoutText(node).font,
      '700 20px "Pigment Mono", ui-monospace, monospace',
    );
    assert.equal(
      layoutText({ ...node, fontFamily: "constructor", fontWeight: NaN }).font,
      legacy.font,
    );
    assert.match(layoutText({ ...node, fontWeight: 0 }).font, /^100 /);

    const point = sizeTextNode(node);
    const wrapped = sizeTextNode({
      ...node,
      sizing: "auto-height",
      width: 300,
    });
    const fixed = sizeTextNode({
      ...node,
      sizing: "fixed",
      width: 150,
      height: 35,
    });
    assert.equal(refreshTextBounds(point), point);
    loaded = true;
    clearFontMetrics();
    const reflowed = refreshTextBounds(point);
    assert.ok(reflowed.width > point.width && reflowed.height > point.height);
    const taller = refreshTextBounds(wrapped);
    assert.equal(taller.width, wrapped.width);
    assert.ok(taller.height > wrapped.height);
    assert.equal(refreshTextBounds(fixed), fixed);
  } finally {
    if (originalCanvas === undefined) delete globalThis.OffscreenCanvas;
    else globalThis.OffscreenCanvas = originalCanvas;
    clearFontMetrics();
  }
});

test("bundled paragraph layout keeps source and glyph geometry through wraps and hard breaks without DOM APIs", async () => {
  const { readFile } = await import("node:fs/promises");
  const { loadGlyphFace } = await import("../src/core/glyph-run.ts");
  const { prepareGlyphParagraph } =
    await import("../src/core/glyph-paragraph.ts");
  const bytes = await readFile(
    new URL("../public/fonts/pigment-sans-latin.woff2", import.meta.url),
  );
  const face = await loadGlyphFace(Uint8Array.from(bytes).buffer);
  const text = "AV office\n\ncafe\u0301cafe\u0301cafe\u0301";
  const size = 24,
    leading = 28.8;
  const prepared = prepareGlyphParagraph(face, text, size);
  const narrow = prepared.layout(70, leading);
  const ranges = (layout) => layout.lines.map(({ start, end }) => [start, end]);
  assert.deepEqual(ranges(narrow), [
    [0, 3],
    [3, 9],
    [10, 10],
    [11, 17],
    [17, 23],
    [23, 26],
  ]);
  assert.deepEqual(ranges(prepared.layout(260, leading)), [
    [0, 9],
    [10, 10],
    [11, 26],
  ]);
  assert.equal(narrow.height, narrow.capHeight + 5 * leading);
  for (const [i, line] of narrow.lines.entries()) {
    const run = face.layout(text.slice(line.start, line.end), size);
    assert.equal(line.baseline, narrow.capHeight + i * leading);
    assert.equal(line.advance, run.advance);
    const placed = narrow.glyphs.slice(line.glyphStart, line.glyphEnd);
    assert.deepEqual(
      placed.map((g) => g.cluster),
      run.glyphs.map((g) => g.cluster + line.start),
    );
    assert.deepEqual(
      placed.map((g) => g.glyphId),
      run.glyphs.map((g) => g.glyphId),
    );
    for (const [j, glyph] of placed.entries()) {
      if (!glyph.ink) continue;
      assert.equal(glyph.ink.y, run.glyphs[j].ink.y + i * leading);
      assert.equal(glyph.drawing.y, run.glyphs[j].drawing.y + i * leading);
      assert.equal(glyph.drawing.graphic, run.glyphs[j].drawing.graphic);
    }
  }
  const layout = (text, width = 100) =>
    prepareGlyphParagraph(face, text, size).layout(width, leading);
  assert.deepEqual(ranges(layout("A\r\n\rB\n")), [
    [0, 1],
    [3, 3],
    [4, 5],
    [6, 6],
  ]);
  assert.deepEqual(ranges(layout("")), [[0, 0]]);
  assert.deepEqual(ranges(layout("   ", 1)), [[0, 3]]);
  assert.deepEqual(ranges(layout("e\u0301e\u0301", 1)), [
    [0, 2],
    [2, 4],
  ]);
  const word = "AV office";
  const exactWidth = face.layout(word, size).advance;
  assert.deepEqual(ranges(layout(word, exactWidth)), [[0, 9]]);
  assert.deepEqual(ranges(layout(word, exactWidth - 0.01)), [
    [0, 3],
    [3, 9],
  ]);
  const wrapped = (value, width) =>
    layout(value, width).lines.map(({ start, end, advance }) => {
      const slice = value.slice(start, end);
      assert.equal(advance, face.measure(slice, size));
      return slice;
    });
  for (const hyphen of ["-", "\u2010"]) {
    const prefix = `A hand${hyphen}`;
    const compound = `${prefix}painted`;
    const threshold = face.measure(prefix, size);
    assert.deepEqual(wrapped(compound, face.measure(compound, size)), [
      compound,
    ]);
    assert.deepEqual(wrapped(compound, threshold), [prefix, "painted"]);
    assert.equal(wrapped(compound, threshold - 0.01)[0], "A ");
  }
  assert.deepEqual(wrapped("A hand\u2011painted", 105).slice(0, 1), ["A "]);
  assert.deepEqual(
    wrapped("A state-of-the-art", face.measure("A state-of-", size)),
    ["A state-of-", "the-art"],
  );
  assert.deepEqual(
    wrapped("A cafe\u0301-bar", face.measure("A cafe\u0301-", size)),
    ["A cafe\u0301-", "bar"],
  );
  assert.deepEqual(wrapped("A -word", face.measure("A -", size)).slice(0, 1), [
    "A ",
  ]);
  assert.equal(layout("AV\n🌏").missingCount, 1);
  assert.equal(layout("AV\toffice").missingCount, 1);
});

test("missing glyph boxes preserve whole graphemes, UTF-16 ranges, and editing through wraps", async () => {
  const { readFile } = await import("node:fs/promises");
  const { loadGlyphFace } = await import("../src/core/glyph-run.ts");
  const { prepareGlyphParagraph } =
    await import("../src/core/glyph-paragraph.ts");
  const { TextEditingModel } = await import("../src/core/text-editing.ts");
  const { hitParagraphCaret, paragraphSelectionRects } =
    await import("../src/core/text-selection.ts");
  const bytes = await readFile(
    new URL("../public/fonts/pigment-sans-latin.woff2", import.meta.url),
  );
  const face = await loadGlyphFace(Uint8Array.from(bytes).buffer);
  const emoji = "👩🏽‍💻";
  const first = `A${emoji}B`;
  const last = "C\u1ab0\t🌏";
  const text = `${first}\r\n${last}`;
  const size = 24,
    leading = 30;
  const run = face.layout(first, size);
  assert.equal(run.advance, face.measure(first, size));
  assert.deepEqual(
    run.glyphs.map(({ cluster }) => cluster),
    [0, 1, 1 + emoji.length],
  );
  const marker = run.glyphs[1];
  assert.equal(marker.missing, emoji);
  assert.equal(marker.glyphId, 0);
  assert.ok(
    marker.advance > 0 &&
      marker.drawing.width > 0 &&
      marker.ink.height === run.capHeight,
  );
  const ligatures = face.layout(`office${emoji}office`, size).glyphs;
  const office = face
    .layout("office", size)
    .glyphs.map(({ glyphId }) => glyphId);
  assert.deepEqual(
    ligatures.map(({ glyphId }) => glyphId),
    [...office, 0, ...office],
  );

  const prepared = prepareGlyphParagraph(face, text, size);
  const wide = prepared.layout(360, leading);
  const narrowWidth =
    Math.min(face.measure(`A${emoji}`, size), face.measure(`${emoji}B`, size)) -
    0.01;
  const narrow = prepared.layout(narrowWidth, leading);
  for (const paragraph of [wide, narrow]) {
    assert.equal(paragraph.missingCount, 4);
    assert.deepEqual(
      paragraph.glyphs
        .filter(({ missing }) => missing)
        .map(({ missing, cluster }) => [missing, cluster]),
      [
        [emoji, 1],
        ["C\u1ab0", first.length + 2],
        ["\t", first.length + 4],
        ["🌏", first.length + 5],
      ],
    );
    const line = paragraph.lines.find(
      ({ start, end }) => start <= 1 && end >= 1 + emoji.length,
    );
    const y = line.baseline - paragraph.capHeight / 2;
    const pick = (offset) =>
      hitParagraphCaret(
        paragraph,
        line.carets.find((stop) => stop.offset === offset).x,
        y,
      );
    assert.ok(
      line.carets.every(
        ({ offset }) => offset <= 1 || offset >= 1 + emoji.length,
      ),
    );
    const reverse = { anchor: pick(1 + emoji.length), focus: pick(1) };
    assert.equal(
      text.slice(reverse.focus.offset, reverse.anchor.offset),
      emoji,
    );
    assert.ok(
      Math.abs(
        paragraphSelectionRects(paragraph, reverse)[0].width - marker.advance,
      ) < 1e-10,
    );
    const model = new TextEditingModel(text);
    model.setSelection(reverse);
    model.run({ type: "delete", unit: "grapheme", direction: "backward" });
    assert.equal(model.text, `AB\r\n${last}`);
    model.run({ type: "undo" });
    assert.equal(model.text, text);
    assert.deepEqual(model.selection, reverse);
  }
  assert.deepEqual(
    narrow.lines.slice(0, 2).map(({ start, end }) => text.slice(start, end)),
    ["A", emoji],
  );
});

test("outline carets hit grapheme boundaries and retain their soft-wrap side through reflow", async () => {
  const { loadGlyphFace } = await import("../src/core/glyph-run.ts");
  const { prepareGlyphParagraph } =
    await import("../src/core/glyph-paragraph.ts");
  const { hitParagraphCaret, paragraphSelectionRects, lineCaretStops } =
    await import("../src/core/text-selection.ts");
  const { readFile } = await import("node:fs/promises");
  const bytes = await readFile(
    new URL("../public/fonts/pigment-sans-latin.woff2", import.meta.url),
  );
  const face = await loadGlyphFace(Uint8Array.from(bytes).buffer);
  const text = "A hand-painted cafe\u0301";
  const prepared = prepareGlyphParagraph(face, text, 24);
  const p = prepared.layout(105, 28.8);
  assert.deepEqual(
    p.lines.map((line) => text.slice(line.start, line.end)),
    ["A hand-", "painted ", "cafe\u0301"],
  );
  const pick = (row, x) =>
    hitParagraphCaret(p, x, p.lines[row].baseline - p.capHeight / 2);
  const previous = pick(0, 1000),
    next = pick(1, -1000);
  assert.deepEqual(previous, { offset: 7, affinity: "upstream" });
  assert.deepEqual(next, { offset: 7, affinity: "downstream" });
  const caret = (focus) =>
    paragraphSelectionRects(p, { anchor: focus, focus })[0];
  assert.equal(caret(previous).x, p.lines[0].advance);
  assert.equal(caret(next).x, 0);
  assert.ok(Math.abs(caret(next).y - caret(previous).y - p.lineHeight) < 1e-10);
  const selection = { anchor: next, focus: pick(2, 1000) };
  assert.equal(selection.focus.offset, text.length);
  assert.deepEqual(
    p.lines[2].carets.map((c) => c.offset),
    [15, 16, 17, 18, 20],
  );
  for (const [i, line] of p.lines.entries()) {
    for (const stop of line.carets)
      assert.equal(pick(i, stop.x).offset, stop.offset);
  }
  const rectangles = paragraphSelectionRects(p, selection);
  assert.deepEqual(
    rectangles.map((r) => r.width),
    p.lines.slice(1).map((l) => l.advance),
  );
  assert.deepEqual(
    paragraphSelectionRects(p, { anchor: selection.focus, focus: next }),
    rectangles,
  );
  const wide = prepared.layout(500, 28.8);
  const [highlight] = paragraphSelectionRects(wide, selection);
  assert.equal(highlight.x, wide.lines[0].carets.find((s) => s.offset === 7).x);
  assert.equal(highlight.x + highlight.width, wide.lines[0].advance);
  const blank = prepareGlyphParagraph(face, "A\r\n\n", 24).layout(500, 28.8);
  const breaks = paragraphSelectionRects(blank, {
    anchor: { offset: 1 },
    focus: { offset: 4 },
  });
  assert.equal(breaks.length, 2);
  assert.ok(breaks.every((r) => r.width > 0));
  assert.deepEqual(blank.lines[2].carets, [{ x: 0, offset: 4 }]);
  const ligature = {
    glyphs: [
      { cluster: 0, advance: 12 },
      { cluster: 2, advance: 4 },
    ],
    advance: 16,
  };
  assert.deepEqual(
    lineCaretStops([5, 6, 7, 8], 0, 3, ligature).map((s) => s.x),
    [0, 6, 12, 16],
  );
});

test("keyboard selection follows graphemes and visual lines and remembers its vertical column", async () => {
  const { readFile } = await import("node:fs/promises");
  const { loadGlyphFace } = await import("../src/core/glyph-run.ts");
  const { prepareGlyphParagraph } =
    await import("../src/core/glyph-paragraph.ts");
  const { TextEditingModel } = await import("../src/core/text-editing.ts");
  const bytes = await readFile(
    new URL("../public/fonts/pigment-sans-latin.woff2", import.meta.url),
  );
  const face = await loadGlyphFace(Uint8Array.from(bytes).buffer);
  const text = "A hand-painted cafe\u0301\r\n\nA hand-";
  const prepared = prepareGlyphParagraph(face, text, 24);
  const p = prepared.layout(105, 28.8);
  const caret = (offset, affinity = "downstream") => ({ offset, affinity });
  const model = new TextEditingModel(text);
  function at(offset, affinity) {
    const focus = caret(offset, affinity);
    model.setSelection({ anchor: focus, focus });
    return model.selection;
  }
  function move(
    direction,
    unit = "grapheme",
    extend = false,
    paragraph = p,
    lines,
  ) {
    model.run({ type: "move", direction, unit, extend, lines }, paragraph);
    return model.selection;
  }
  const end = move("forward", "lineBoundary");
  assert.deepEqual(end.focus, caret(7, "upstream"));
  assert.deepEqual(move("forward", "grapheme", true), {
    anchor: end.focus,
    focus: caret(8),
  });
  assert.deepEqual(move("backward"), end);
  at(8);
  const start = move("backward", "lineBoundary");
  assert.deepEqual(start.focus, caret(7));
  const wide = prepared.layout(500, 28.8);
  assert.equal(move("forward", "lineBoundary", false, wide).focus.offset, 20);
  model.setSelection(start);
  assert.equal(move("forward", "lineBoundary").focus.offset, 15);
  model.setSelection(end);
  assert.equal(move("backward", "lineBoundary").focus.offset, 0);
  for (const [offset, direction, expected] of [
    [7, "backward", 6],
    [0, "backward", 0],
    [18, "forward", 20],
    [20, "backward", 18],
    [20, "forward", 22],
    [22, "backward", 20],
  ]) {
    at(offset);
    assert.equal(move(direction).focus.offset, expected);
  }
  at(0);
  assert.equal(move("forward", "line", false, p, 2).focus.offset, 15);
  assert.equal(move("backward", "line", false, p, 2).focus.offset, 0);
  const last = at(p.lines.at(-1).end, "upstream");
  assert.equal(move("backward", "line", true).focus.offset, 22);
  const again = move("backward", "line", true);
  assert.equal(again.focus.offset, 20);
  move("forward", "line", true);
  assert.deepEqual(move("forward", "line", true), last);
  model.setSelection(again);
  assert.deepEqual(move("forward"), last);
});

test("word and paragraph gestures follow ink on either side of a boundary and keep whole source units", async () => {
  const { readFile } = await import("node:fs/promises");
  const { loadGlyphFace } = await import("../src/core/glyph-run.ts");
  const { prepareGlyphParagraph } =
    await import("../src/core/glyph-paragraph.ts");
  const { hitTextUnit } = await import("../src/core/text-selection.ts");
  const bytes = await readFile(
    new URL("../public/fonts/pigment-sans-latin.woff2", import.meta.url),
  );
  const face = await loadGlyphFace(Uint8Array.from(bytes).buffer);
  const text = "A hand-painted cafe\u0301\r\n\r\ncan't.";
  const p = prepareGlyphParagraph(face, text, 24).layout(105, 28.8);
  const source = (s) =>
    text.slice(
      Math.min(s.anchor.offset, s.focus.offset),
      Math.max(s.anchor.offset, s.focus.offset),
    );
  const hit = (row, x, unit) =>
    source(
      hitTextUnit(p, text, x, p.lines[row].baseline - p.capHeight / 2, unit),
    );
  const hyphen = p.lines[0].carets.at(-2).x;
  assert.equal(hit(0, hyphen - 0.01, "word"), "hand");
  assert.equal(hit(0, hyphen + 0.01, "word"), "-");
  assert.equal(hit(0, 1000, "word"), "-");
  assert.equal(hit(1, 0, "word"), "painted");
  assert.equal(hit(1, 1000, "word"), " ");
  assert.equal(hit(2, 1000, "word"), "cafe\u0301");
  assert.equal(hit(4, 1, "word"), "can't");
  assert.equal(hit(4, 1000, "word"), ".");
  for (const row of [0, 1, 2])
    assert.equal(hit(row, 0, "paragraph"), "A hand-painted cafe\u0301\r\n");
  assert.equal(hit(3, 0, "paragraph"), "\r\n");
  assert.equal(hit(4, 1000, "paragraph"), "can't.");
});
