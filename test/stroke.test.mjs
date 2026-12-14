import test from "node:test";
import assert from "node:assert/strict";
import { roundedRectDistance } from "../src/core/shapes.ts";
import {
  compositeStroke,
  insetRoundedRectDistance,
  roundedRectCoverages,
} from "../src/core/stroke.ts";

function approximately(actual, expected, tolerance = 1e-12) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${expected}, got ${actual}`,
  );
}

function coverage(point, strokeWidth, radius = 10, pixelWidth = 1) {
  return roundedRectCoverages(
    100,
    60,
    strokeWidth,
    roundedRectDistance(point, 100, 60, radius),
    insetRoundedRectDistance(point, 100, 60, radius, strokeWidth),
    pixelWidth,
    pixelWidth,
  );
}

test("inset distances preserve straight edges and concentric rounded corners", () => {
  assert.equal(insetRoundedRectDistance({ x: 50, y: 4 }, 100, 60, 10, 4), 0);
  assert.equal(insetRoundedRectDistance({ x: 50, y: 30 }, 100, 60, 10, 4), -26);
  assert.equal(insetRoundedRectDistance({ x: 50, y: 0 }, 100, 60, 10, 4), 4);
  // Radius 10 inset by 5 leaves an arc centered at (10,10), with radius 5.
  approximately(insetRoundedRectDistance({ x: 7, y: 6 }, 100, 60, 10, 5), 0);
  approximately(insetRoundedRectDistance({ x: 4, y: 2 }, 100, 60, 10, 5), 5);
});

test("insets beyond the corner radius have sharp inner corners", () => {
  assert.equal(insetRoundedRectDistance({ x: 12, y: 12 }, 100, 60, 10, 12), 0);
  assert.equal(insetRoundedRectDistance({ x: 9, y: 8 }, 100, 60, 10, 12), 5);
  assert.equal(insetRoundedRectDistance({ x: 12, y: 12 }, 100, 60, 0, 12), 0);
  // Clamp the outer radius before subtracting the inset: radius 100 becomes 30.
  approximately(insetRoundedRectDistance({ x: 15, y: 10 }, 100, 60, 100, 5), 0);
});

test("coverage partitions interior, stroke band, and both antialiased boundaries", () => {
  assert.deepEqual(coverage({ x: 50, y: 30 }, 4), {
    outer: 1,
    inner: 1,
    stroke: 0,
  });
  assert.deepEqual(coverage({ x: 50, y: 2 }, 4), {
    outer: 1,
    inner: 0,
    stroke: 1,
  });
  assert.deepEqual(coverage({ x: 50, y: 4 }, 4), {
    outer: 1,
    inner: 0.5,
    stroke: 0.5,
  });
  assert.deepEqual(coverage({ x: 50, y: 0 }, 4), {
    outer: 0.5,
    inner: 0,
    stroke: 0.5,
  });
  assert.deepEqual(coverage({ x: 50, y: -1 }, 4), {
    outer: 0,
    inner: 0,
    stroke: 0,
  });
  assert.deepEqual(coverage({ x: 50, y: 0 }, 0.25), {
    outer: 0.5,
    inner: 0.25,
    stroke: 0.25,
  });
});

test("zero and negative widths retain the original fill coverage", () => {
  for (const strokeWidth of [0, -5]) {
    assert.deepEqual(coverage({ x: 50, y: 0 }, strokeWidth), {
      outer: 0.5,
      inner: 0.5,
      stroke: 0,
    });
    assert.equal(
      insetRoundedRectDistance({ x: 50, y: 0 }, 100, 60, 10, strokeWidth),
      0,
    );
    assert.deepEqual(coverage({ x: 50, y: 30 }, strokeWidth), {
      outer: 1,
      inner: 1,
      stroke: 0,
    });
  }
});

test("collapsed interiors become entirely stroke, while empty outer shapes stay empty", () => {
  for (const strokeWidth of [30, 31, 100]) {
    assert.deepEqual(coverage({ x: 50, y: 30 }, strokeWidth), {
      outer: 1,
      inner: 0,
      stroke: 1,
    });
    assert.deepEqual(coverage({ x: 50, y: 0 }, strokeWidth), {
      outer: 0.5,
      inner: 0,
      stroke: 0.5,
    });
    assert.ok(
      Number.isFinite(
        insetRoundedRectDistance({ x: 50, y: 30 }, 100, 60, 10, strokeWidth),
      ),
    );
  }
  for (const [width, height] of [
    [0, 60],
    [100, 0],
    [0, 0],
  ]) {
    assert.deepEqual(roundedRectCoverages(width, height, 4, -1, -1, 1, 1), {
      outer: 0,
      inner: 0,
      stroke: 0,
    });
  }
});

test("independent edge slopes cannot create negative stroke coverage", () => {
  assert.deepEqual(roundedRectCoverages(100, 60, 0.1, 0.25, 0.35, 1, 4), {
    outer: 0.25,
    inner: 0.25,
    stroke: 0,
  });
  assert.deepEqual(roundedRectCoverages(100, 60, 4, 0, 4, 0, 0), {
    outer: 0.5,
    inner: 0,
    stroke: 0.5,
  });
});

test("stroke alpha composites over the fill and transparent fills produce outlines", () => {
  const fill = Object.freeze({ r: 1, g: 0, b: 0, a: 1 });
  const stroke = Object.freeze({ r: 0, g: 0, b: 0.5, a: 0.5 });
  const transparent = Object.freeze({ r: 0, g: 0, b: 0, a: 0 });
  assert.deepEqual(compositeStroke(fill, stroke, 1, 0), {
    r: 0.5,
    g: 0,
    b: 0.5,
    a: 1,
  });
  assert.deepEqual(compositeStroke(fill, stroke, 1, 0.5), {
    r: 0.75,
    g: 0,
    b: 0.25,
    a: 1,
  });
  assert.deepEqual(compositeStroke(transparent, stroke, 1, 0), stroke);
  assert.deepEqual(compositeStroke(transparent, stroke, 1, 1), transparent);
  assert.deepEqual(compositeStroke(fill, transparent, 1, 0), fill);
});

test("shared outer coverage is applied once without an opaque edge halo", () => {
  const red = { r: 1, g: 0, b: 0, a: 1 };
  const blue = { r: 0, g: 0, b: 1, a: 1 };
  assert.deepEqual(compositeStroke(red, blue, 0.5, 0), {
    r: 0,
    g: 0,
    b: 0.5,
    a: 0.5,
  });
  assert.deepEqual(compositeStroke(red, blue, 0.5, 0.25), {
    r: 0.25,
    g: 0,
    b: 0.25,
    a: 0.5,
  });
  const translucentFill = { r: 0.5, g: 0, b: 0, a: 0.5 };
  const translucentStroke = { r: 0, g: 0, b: 0.5, a: 0.5 };
  assert.deepEqual(
    compositeStroke(translucentFill, translucentStroke, 0.5, 0),
    { r: 0.125, g: 0, b: 0.25, a: 0.375 },
  );
});
