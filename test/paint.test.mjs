import test from "node:test";
import assert from "node:assert/strict";
import { premultiply, interpolateColors } from "../src/core/color.ts";
import { gradientPosition, samplePaint } from "../src/core/paint.ts";

const red = Object.freeze({ r: 1, g: 0, b: 0, a: 1 });
const blue = Object.freeze({ r: 0, g: 0, b: 1, a: 1 });

test("gradient position projects onto the axis and clamps beyond its endpoints", () => {
  const start = { x: 2, y: 3 };
  const end = { x: 6, y: 6 };
  assert.equal(gradientPosition(start, start, end), 0);
  assert.equal(gradientPosition(end, start, end), 1);
  assert.equal(gradientPosition({ x: 4, y: 4.5 }, start, end), 0.5);
  // This point is displaced perpendicular to the axis from its midpoint.
  assert.equal(gradientPosition({ x: 2.5, y: 6.5 }, start, end), 0.5);
  assert.equal(gradientPosition({ x: -2, y: 0 }, start, end), 0);
  assert.equal(gradientPosition({ x: 10, y: 9 }, start, end), 1);
  assert.equal(gradientPosition({ x: 3, y: 3.75 }, end, start), 0.75);
});

test("coincident gradient endpoints consistently select the first stop", () => {
  const paint = {
    type: "linear-gradient",
    start: { x: 5, y: 7 },
    end: { x: 5, y: 7 },
    colors: [{ r: 1, g: 0.5, b: 0, a: 0.5 }, blue],
  };
  for (const point of [
    { x: 5, y: 7 },
    { x: -100, y: 400 },
  ]) {
    assert.equal(gradientPosition(point, paint.start, paint.end), 0);
    assert.deepEqual(samplePaint(paint, point), {
      r: 0.5,
      g: 0.25,
      b: 0,
      a: 0.5,
    });
  }
});

test("opaque endpoints, midpoint and clamped colors have independent expected values", () => {
  assert.deepEqual(interpolateColors(red, blue, 0), red);
  assert.deepEqual(interpolateColors(red, blue, 1), blue);
  assert.deepEqual(interpolateColors(red, blue, 0.5), {
    r: 0.5,
    g: 0,
    b: 0.5,
    a: 1,
  });
  assert.deepEqual(interpolateColors(red, blue, -2), red);
  assert.deepEqual(interpolateColors(red, blue, 4), blue);
});

test("a transparent colored stop contributes no RGB fringe", () => {
  const transparentRed = { r: 1, g: 0, b: 0, a: 0 };
  assert.deepEqual(interpolateColors(transparentRed, blue, 0.5), {
    r: 0,
    g: 0,
    b: 0.5,
    a: 0.5,
  });
  assert.deepEqual(
    interpolateColors(transparentRed, { r: 0, g: 1, b: 0, a: 0 }, 0.5),
    { r: 0, g: 0, b: 0, a: 0 },
  );
});

test("different endpoint alphas interpolate alongside premultiplied RGB", () => {
  assert.deepEqual(
    interpolateColors({ ...red, a: 0.25 }, { ...blue, a: 0.75 }, 0.5),
    { r: 0.125, g: 0, b: 0.375, a: 0.5 },
  );
});

test("solid paints return the same premultiplied color at every local point", () => {
  const paint = { type: "solid", color: { r: 0.8, g: 0.4, b: 0.2, a: 0.5 } };
  const expected = { r: 0.4, g: 0.2, b: 0.1, a: 0.5 };
  assert.deepEqual(premultiply(paint.color), expected);
  assert.deepEqual(samplePaint(paint, { x: 0, y: 0 }), expected);
  assert.deepEqual(samplePaint(paint, { x: -10, y: 100 }), expected);
});

test("sampling respects local positions and leaves paint, stops and points untouched", () => {
  const paint = Object.freeze({
    type: "linear-gradient",
    start: Object.freeze({ x: 0, y: 0 }),
    end: Object.freeze({ x: 100, y: 0 }),
    colors: Object.freeze([red, blue]),
  });
  const point = Object.freeze({ x: 25, y: 50 });
  assert.deepEqual(samplePaint(paint, point), { r: 0.75, g: 0, b: 0.25, a: 1 });
  assert.deepEqual(point, { x: 25, y: 50 });
  assert.deepEqual(paint.start, { x: 0, y: 0 });
  assert.deepEqual(paint.end, { x: 100, y: 0 });
  assert.deepEqual(paint.colors, [red, blue]);
  assert.notEqual(samplePaint({ type: "solid", color: red }, point), red);
});
