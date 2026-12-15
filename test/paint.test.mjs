import test from "node:test";
import assert from "node:assert/strict";
import { premultiply, interpolateColors } from "../src/core/color.ts";
import {
  gradientPosition,
  samplePaint,
  sampledStop,
  gradientStops,
} from "../src/core/paint.ts";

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

test("explicit ramps clamp outside their stops, honor hard edges and insert without an alpha fringe", () => {
  const axis = {
    type: "linear-gradient",
    start: { x: 0, y: 0 },
    end: { x: 100, y: 0 },
  };
  const paint = {
    ...axis,
    stops: [
      { offset: 0.2, color: red },
      { offset: 0.5, color: red },
      { offset: 0.5, color: blue },
      { offset: 0.8, color: blue },
    ],
  };
  for (const x of [-20, 0, 49.99, 50, 99, 120])
    assert.deepEqual(samplePaint(paint, { x, y: 0 }), x < 50 ? red : blue);
  const legacy = { ...axis, colors: [red, { ...blue, a: 0 }] };
  const stops = gradientStops(legacy);
  const mid = sampledStop(stops, 0.25);
  assert.deepEqual(mid, { offset: 0.25, color: { ...red, a: 0.75 } });
  const expanded = { ...axis, stops: [stops[0], mid, stops[1]] };
  for (const x of [0, 12.5, 25, 50, 100])
    assert.deepEqual(
      samplePaint(expanded, { x, y: 0 }),
      samplePaint(legacy, { x, y: 0 }),
    );
  const collapsed = {
    ...axis,
    end: axis.start,
    stops: [
      { offset: 0, color: red },
      { offset: 0, color: blue },
    ],
  };
  assert.deepEqual(samplePaint(collapsed, axis.start), red);
});

test("centered paints use the inverse of both radii and clamp past the boundary", () => {
  const shape = {
    start: { x: 10, y: 10 },
    end: { x: 10, y: 30 },
    secondary: { x: 0, y: 15 },
    stops: [
      { offset: 0, color: red },
      { offset: 1, color: blue },
    ],
  };
  const at = (type, u, v) =>
    samplePaint({ ...shape, type }, { x: 10 - 10 * v, y: 10 + 20 * u + 5 * v });
  const halfway = interpolateColors(red, blue, 0.5);
  assert.deepEqual(at("radial-gradient", 0.3, 0.4), halfway);
  assert.deepEqual(at("diamond-gradient", 0.25, -0.25), halfway);
  for (const type of ["radial-gradient", "diamond-gradient"]) {
    assert.deepEqual(at(type, 0, 0), red);
    assert.deepEqual(at(type, 0, -1), blue);
    assert.deepEqual(at(type, 2, 1), blue);
  }
  for (const [u, v, t] of [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0.25],
    [-1, 0, 0.5],
    [0, -1, 0.75],
  ]) {
    assert.deepEqual(
      at("angular-gradient", u, v),
      interpolateColors(red, blue, t),
    );
  }
  for (const type of [
    "radial-gradient",
    "angular-gradient",
    "diamond-gradient",
  ]) {
    assert.deepEqual(
      samplePaint({ ...shape, type, secondary: shape.end }, { x: 100, y: 90 }),
      red,
    );
  }
});

test("OKLab produces known midpoints, respects opacity and leaves the default ramp unchanged", () => {
  const axis = {
    type: "linear-gradient",
    start: { x: 0, y: 0 },
    end: { x: 1, y: 0 },
    colors: [red, blue],
  };
  const midpoint = { x: 0.5, y: 0 };
  const lab = { ...axis, interpolation: "oklab" };
  assert.deepEqual(samplePaint(axis, midpoint), { r: 0.5, g: 0, b: 0.5, a: 1 });
  const mid = samplePaint(lab, midpoint);
  const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-5, `${x} != ${y}`);
  near(mid.r, 0.55044);
  near(mid.g, 0.32562);
  near(mid.b, 0.6365);
  const black = { r: 0, g: 0, b: 0, a: 1 },
    white = { r: 1, g: 1, b: 1, a: 1 };
  near(samplePaint({ ...lab, colors: [black, white] }, midpoint).g, 0.388573);
  const stops = gradientStops({ ...lab, colors: [{ ...red, a: 1 / 3 }, blue] });
  const inserted = sampledStop(stops, 0.25, "oklab");
  near(inserted.color.a, 0.5);
  for (const channel of ["r", "g", "b"])
    near(inserted.color[channel], mid[channel]);
  const hard = {
    ...lab,
    colors: undefined,
    stops: [stops[0], inserted, { offset: 0.25, color: white }, stops[1]],
  };
  assert.deepEqual(samplePaint(hard, { x: 0.25, y: 0 }), white);
  assert.deepEqual(
    samplePaint({ ...lab, colors: [red, { ...blue, a: 0 }] }, midpoint),
    { r: 0.5, g: 0, b: 0, a: 0.5 },
  );
});
