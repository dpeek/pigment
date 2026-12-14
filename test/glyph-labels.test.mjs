import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { loadGlyphFace } from "../src/core/glyph-run.ts";
import { fontForFamily } from "../src/font.ts";
import { createLabelShaper, drawGlyphLabels } from "../src/ui/glyph-labels.ts";
import {
  fitLabel,
  layoutLabel,
  measureText,
  setUiLabelShaper,
  shapeUiLabel,
} from "../src/ui/text.ts";

async function load(family) {
  const bytes = await readFile(
    new URL(`../public/fonts/pigment-${family}-latin.woff2`, import.meta.url),
  );
  return loadGlyphFace(Uint8Array.from(bytes).buffer);
}

const color = { r: 1, g: 1, b: 1, a: 1 };
const sansFont = fontForFamily("katagami-sans", 13, 500);
const label = (text, font = sansFont) => ({
  text,
  font,
  x: 80,
  y: 32,
  align: "center",
  color,
});

test("bundled label faces cache runs and use the requested family and weight for advance and outlines", async () => {
  const [sans, serif, mono] = await Promise.all([
    load("sans"),
    load("serif"),
    load("mono"),
  ]);
  const shaper = createLabelShaper({
    "katagami-sans": sans,
    "katagami-serif": serif,
    "katagami-mono": mono,
  });
  const display = "AV office";
  const medium = shaper(display, sansFont);
  assert.equal(shaper(display, sansFont), medium);
  assert.equal(medium.advance, sans.atWeight(500).measure(display, 13));
  const regular = shaper(display, fontForFamily("katagami-sans", 13, 400));
  assert.notEqual(medium.advance, regular.advance);
  assert.notDeepEqual(
    medium.glyphs[0].drawing.graphic.shapes,
    regular.glyphs[0].drawing.graphic.shapes,
  );
  const digits = shaper("1024", fontForFamily("katagami-mono", 13));
  assert.deepEqual(
    digits.glyphs.map(({ advance }) => advance),
    Array(4).fill(digits.advance / 4),
  );
  const serifRun = shaper(display, fontForFamily("katagami-serif", 13));
  assert.equal(serifRun.advance, serif.measure(display, 13));
  assert.notDeepEqual(
    serifRun.glyphs[0].drawing.graphic.shapes,
    regular.glyphs[0].drawing.graphic.shapes,
  );
});

test("truncation and Slug placement reuse one glyph run and preserve label order and clipping", async () => {
  const shaper = createLabelShaper({ "katagami-sans": await load("sans") });
  const text = "Ae\u0301…";
  const run = shaper(text, sansFont);
  const fitted = layoutLabel(label("Ae\u0301BCD"), shaper, run.advance);
  assert.equal(fitted.text, text);
  assert.equal(fitted.glyphRun, run);
  assert.equal(
    layoutLabel(label("Ae\u0301BCD"), shaper, run.advance - 0.01).text,
    "A…",
  );

  const clip = { x: 15, y: 20, width: 90, height: 20 };
  const fallback = label("🌏");
  const layers = drawGlyphLabels([
    { clip, rectangles: [], icons: [], labels: [fitted, fallback, fitted] },
  ]);
  assert.equal(layers.length, 2);
  assert.equal(layers[0].clip, clip);
  assert.equal(layers[1].clip, clip);
  assert.deepEqual(layers[0].labels, [fallback]);
  assert.deepEqual(layers[1].labels, []);
  assert.deepEqual(layers[0].icons, layers[1].icons);
  const drawing = run.glyphs[0].drawing;
  assert.equal(layers[0].icons[0].source.graphic, drawing.graphic);
  assert.equal(layers[0].icons[0].x, fitted.x - run.advance / 2 + drawing.x);
  assert.equal(layers[0].icons[0].y, fitted.y - run.capHeight / 2 + drawing.y);
});

test("unsupported labels measure and truncate using outlined missing-glyph boxes", async () => {
  const shaper = createLabelShaper({ "katagami-sans": await load("sans") });
  const ellipsized = "A🌏…";
  const run = shaper(ellipsized, sansFont);
  const fitted = layoutLabel(label("A🌏BCD"), shaper, run.advance);
  assert.equal(fitted.text, ellipsized);
  assert.equal(fitted.glyphRun, run);
  assert.equal(run.glyphs[1].missing, "🌏");
  assert.equal(run.glyphs[2].cluster, 3);
  const [layer] = drawGlyphLabels([
    { rectangles: [], icons: [], labels: [fitted] },
  ]);
  assert.equal(layer.icons[1].source.graphic, run.glyphs[1].drawing.graphic);
  assert.deepEqual(layer.labels, []);
  assert.equal(
    shaper("A".repeat(512) + "🌏", sansFont).glyphs.at(-1).missing,
    "🌏",
  );
});

test("UI measurement and overlay painting share the active outline face without browser text APIs", async (t) => {
  const shaper = createLabelShaper({ "katagami-sans": await load("sans") });
  setUiLabelShaper(shaper);
  t.after(() => setUiLabelShaper(undefined));
  const text = "A🌏…";
  const run = shaper(text, sansFont);
  assert.equal(measureText(text, sansFont), run.advance);
  assert.equal(fitLabel("A🌏BCD", run.advance, sansFont), text);
  const [layer] = drawGlyphLabels(
    [{ rectangles: [], icons: [], labels: [label(text)] }],
    shapeUiLabel,
  );
  assert.deepEqual(layer.labels, []);
  assert.equal(layer.icons[1].source.graphic, run.glyphs[1].drawing.graphic);
});
