import assert from "node:assert/strict";
import test from "node:test";
import { clearFontMetrics } from "../src/text-metrics.ts";
import { fitLabel, measureText } from "../src/ui/text.ts";

test("UI advances reuse text and font measurements until fonts change", () => {
  const canvas = globalThis.OffscreenCanvas;
  let width = 0,
    calls = 0;
  globalThis.OffscreenCanvas = class {
    getContext() {
      return {
        measureText() {
          calls++;
          return { width };
        },
      };
    }
  };
  try {
    clearFontMetrics();
    assert.equal(measureText("Select", "12px serif"), 0);
    width = 30;
    assert.equal(measureText("Select", "12px serif"), 0);
    assert.equal(measureText("Select", "14px serif"), 30);
    assert.equal(measureText("Done", "12px serif"), 30);
    assert.equal(calls, 3);
    clearFontMetrics();
    assert.equal(measureText("Select", "12px serif"), 30);
    assert.equal(calls, 4);

    for (let i = 0; i < 300; i++) measureText(String(i), "12px serif");
    width = 42;
    assert.equal(measureText("Select", "12px serif"), 42);
  } finally {
    if (canvas === undefined) delete globalThis.OffscreenCanvas;
    else globalThis.OffscreenCanvas = canvas;
    clearFontMetrics();
  }
});

test("ellipsis preserves complete graphemes when a label barely fits", () => {
  const widthOf = (value) => value.length;
  for (const cluster of ["🔎", "🇦🇺", "👩🏽‍💻", "é"]) {
    const text = "A" + cluster + "XYZ";
    assert.equal(fitLabel(text, 1 + cluster.length, "", widthOf), "A…");
    assert.equal(
      fitLabel(text, 2 + cluster.length, "", widthOf),
      "A" + cluster + "…",
    );
    assert.equal(fitLabel(text, 1, "", widthOf), "…");
    assert.equal(fitLabel(text, 0.5, "", widthOf), "");
    assert.equal(fitLabel(text, text.length, "", widthOf), text);
  }
});

test("fitting a long label uses logarithmically many advance measurements", () => {
  let probes = 0;
  const text = "Abcd".repeat(2500);
  const fitted = fitLabel(text, 137, "", (value) => {
    probes++;
    return value.length;
  });
  assert.equal(fitted, text.slice(0, 136) + "…");
  assert.ok(probes <= 2 + Math.ceil(Math.log2(text.length + 1)));
});
